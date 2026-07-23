"use strict";

const fs = require("fs");
const path = require("path");

function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fallback; }
}

function ruleMap() {
  const file = path.join(__dirname, "..", "..", "config", "rules.json");
  return Object.fromEntries((loadJson(file, { rules: [] }).rules || []).filter(rule => String(rule.id || "").startsWith("ARCH_")).map(rule => [rule.id, rule]));
}

function exceptionActive(ruleId, namespace, resource) {
  const file = path.join(__dirname, "..", "..", "config", "rule-exceptions.json");
  const today = new Date().toISOString().slice(0, 10);
  return (loadJson(file, { exceptions: [] }).exceptions || []).some(item => item.ruleId === ruleId && item.namespace === namespace && (!item.resource || item.resource === resource) && (!item.expiresOn || item.expiresOn >= today));
}

function enabled(rule, context, resource) {
  if (!rule || rule.enabled === false || exceptionActive(rule.id, context.namespace, resource)) return false;
  const environments = rule.environments || ["all"];
  const env = String(context.environment || context.namespace || "").toLowerCase();
  return environments.includes("all") || environments.includes(context.namespace) || environments.map(item => String(item).toLowerCase()).includes(env);
}

function makeFinding(rule, data) {
  return {
    ruleId: rule.id,
    severity: rule.severity || data.severity || "MEDIUM",
    type: rule.type,
    description: rule.description,
    recommendationHint: rule.recommendation,
    category: data.category,
    nodeId: data.nodeId || null,
    edgeId: data.edgeId || null,
    confidence: data.confidence ?? 0.9,
    manualReview: data.manualReview === true,
    evidence: data.evidence || [],
    facts: data.facts || {}
  };
}

function evaluate(evidence, context = {}) {
  const rules = ruleMap();
  const findings = [];
  const nodes = evidence.graph?.nodes || [];

  for (const node of nodes.filter(item => !["Ingress", "ExternalDependency", "Service"].includes(item.kind))) {
    const fanIn = node.metrics?.fanIn || 0;
    const fanOut = node.metrics?.fanOut || 0;

    let rule = rules.ARCH_SPOF_NO_REDUNDANCY;
    if (enabled(rule, context, node.id) && node.kind === "Deployment" && Number(node.replicas || 0) < 2 && !node.pdb?.present && fanIn >= 1) {
      findings.push(makeFinding(rule, {
        category: "RESILIENCE", nodeId: node.id, confidence: 0.96,
        evidence: [`${node.kind}/${node.id} has ${node.replicas} replica(s).`, "No matching PodDisruptionBudget was found.", `The node has ${fanIn} upstream caller(s): ${(node.metrics?.upstream || []).join(", ")}.`],
        facts: { replicas: node.replicas, hasPdb: false, fanIn, upstream: node.metrics?.upstream || [], kind: node.kind }
      }));
    }

    rule = rules.ARCH_NO_AUTOSCALING_ON_HOTPATH;
    if (enabled(rule, context, node.id) && ["Deployment", "StatefulSet"].includes(node.kind) && fanIn >= 3 && !node.hpa?.present) {
      findings.push(makeFinding(rule, {
        category: "RESILIENCE", nodeId: node.id, confidence: 0.94,
        evidence: [`${node.id} receives traffic from ${fanIn} upstream services.`, "No HorizontalPodAutoscaler targets this workload."],
        facts: { fanIn, upstream: node.metrics?.upstream || [], hasHpa: false, kind: node.kind }
      }));
    }

    rule = rules.ARCH_TIGHT_COUPLING;
    if (enabled(rule, context, node.id) && fanOut >= 4 && !node.resilience?.present) {
      findings.push(makeFinding(rule, {
        category: "COUPLING", nodeId: node.id, confidence: 0.68, manualReview: true,
        evidence: [`${node.id} has ${fanOut} downstream dependencies: ${(node.metrics?.downstream || []).join(", ")}.`, "No timeout/circuit-breaker evidence was found in workload annotations, environment, command, or args."],
        facts: { fanOut, downstream: node.metrics?.downstream || [], resilienceIndicators: node.resilience?.indicators || [] }
      }));
    }

    rule = rules.ARCH_UNPROTECTED_STATEFUL_HOTPATH;
    if (enabled(rule, context, node.id) && node.stateful && fanIn >= 2 && (Number(node.replicas || 0) < 2 || !node.pdb?.present)) {
      findings.push(makeFinding(rule, {
        category: "STATEFUL_RESILIENCE", nodeId: node.id, confidence: 0.97,
        evidence: [`StatefulSet/${node.id} is a dependency for ${fanIn} services.`, `${node.replicas} replica(s) configured.`, node.pdb?.present ? "A PDB is present." : "No PDB is present."],
        facts: { fanIn, upstream: node.metrics?.upstream || [], replicas: node.replicas, hasPdb: node.pdb?.present, kind: node.kind }
      }));
    }

    rule = rules.ARCH_PUBLIC_EXPOSURE_ON_CRITICAL_PATH;
    if (enabled(rule, context, node.id) && (node.publicExposure || []).length > 0 && fanOut >= 1) {
      findings.push(makeFinding(rule, {
        category: "EXPOSURE", nodeId: node.id, confidence: 0.95,
        evidence: [`${node.id} is exposed through ${(node.publicExposure || []).map(item => `${item.name} (${item.type})`).join(", ")}.`, `It calls ${fanOut} internal downstream service(s): ${(node.metrics?.downstream || []).join(", ")}.`],
        facts: { serviceType: node.serviceType, publicServices: node.publicExposure || [], fanOut, downstream: node.metrics?.downstream || [] }
      }));
    }
  }

  const segmentationRule = rules.ARCH_MISSING_NETWORK_SEGMENTATION;
  if (enabled(segmentationRule, context, `namespace:${context.namespace}`) && evidence.namespaceFacts.workloadCount > 1 && evidence.namespaceFacts.networkPolicyCount === 0) {
    findings.push(makeFinding(segmentationRule, {
      category: "SECURITY", nodeId: `namespace:${context.namespace}`, confidence: 0.99,
      evidence: [`Namespace ${context.namespace} contains ${evidence.namespaceFacts.workloadCount} workloads.`, "No NetworkPolicy exists anywhere in the namespace."],
      facts: { workloadCount: evidence.namespaceFacts.workloadCount, networkPolicyCount: 0 }
    }));
  }

  return findings;
}

module.exports = { evaluate, ruleMap, enabled, makeFinding };
