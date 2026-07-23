"use strict";

const { ruleMap, enabled, makeFinding } = require("./architecturePatternAgent");

function workloadNodes(evidence) {
  return (evidence.graph?.nodes || []).filter(node => !["Ingress", "ExternalDependency", "Service"].includes(node.kind));
}

function containerPorts(workload = {}) {
  return (workload.containers || []).flatMap(container => (container.ports || []).map(port => ({
    name: port.name || null,
    port: Number(port.port),
    protocol: port.protocol || "TCP"
  }))).filter(item => Number.isInteger(item.port));
}

function targetPortMatches(servicePort = {}, workload = {}) {
  const ports = containerPorts(workload);
  const target = servicePort.targetPort ?? servicePort.port;
  if (typeof target === "number" || /^\d+$/.test(String(target || ""))) return ports.some(port => port.port === Number(target));
  return ports.some(port => port.name && port.name === target);
}

function normalizeImage(value) {
  return String(value || "").replace(/^docker-pullable:\/\//, "").split("@")[0];
}

function imageIsMutable(value) {
  const image = String(value || "").split("@")[0];
  const lastSlash = image.lastIndexOf("/");
  const lastColon = image.lastIndexOf(":");
  return lastColon <= lastSlash || image.slice(lastColon + 1).toLowerCase() === "latest";
}

function findSynchronousCycles(evidence) {
  const allowed = new Set(workloadNodes(evidence).map(node => node.id));
  const adjacency = new Map([...allowed].map(id => [id, []]));
  for (const edge of evidence.graph?.edges || []) {
    if (!edge.synchronous || !allowed.has(edge.from) || !allowed.has(edge.to)) continue;
    adjacency.get(edge.from).push(edge.to);
  }

  const found = new Map();
  function canonical(cycle) {
    const nodes = cycle.slice(0, -1);
    const rotations = nodes.map((_, index) => [...nodes.slice(index), ...nodes.slice(0, index)]);
    const reversed = [...nodes].reverse();
    rotations.push(...reversed.map((_, index) => [...reversed.slice(index), ...reversed.slice(0, index)]));
    return rotations.map(items => items.join("->")).sort()[0];
  }

  function visit(start, current, path, visiting) {
    if (path.length > allowed.size + 1) return;
    for (const next of adjacency.get(current) || []) {
      if (next === start && path.length >= 2) {
        const cycle = [...path, start];
        found.set(canonical(cycle), cycle);
        continue;
      }
      if (visiting.has(next)) continue;
      visiting.add(next);
      visit(start, next, [...path, next], visiting);
      visiting.delete(next);
    }
  }

  for (const start of allowed) visit(start, start, [start], new Set([start]));
  return [...found.values()];
}

function evaluate(evidence, context = {}) {
  const rules = ruleMap();
  const findings = [];
  const inventory = evidence.inventory || {};
  const nodesById = evidence.nodesById || {};
  const workloads = inventory.workloads || [];
  const services = inventory.services || [];
  const pods = inventory.pods || [];
  const configMaps = new Set((inventory.configMaps || []).map(item => item.name));

  for (const service of services) {
    let rule = rules.ARCH_SERVICE_SELECTOR_NO_BACKEND;
    const hasSelector = Object.keys(service.selector || {}).length > 0;
    const matchedWorkloads = service.matchedWorkloads || [];
    const readyPods = service.readyPods || [];
    if (enabled(rule, context, service.name) && hasSelector && matchedWorkloads.length === 0) {
      const sameNameCandidate = workloads.find(workload => workload.name === service.name && Object.keys(workload.selector || {}).length > 0);
      findings.push(makeFinding(rule, {
        category: "SERVICE_ROUTING",
        nodeId: service.name,
        confidence: sameNameCandidate ? 0.98 : 0.92,
        evidence: [
          `Service/${service.name} selector is ${JSON.stringify(service.selector || {})}.`,
          `${matchedWorkloads.length} workload(s) and ${readyPods.length} ready pod(s) match the selector.`
        ],
        facts: {
          selector: service.selector || {}, matchedWorkloads, readyPods,
          repairCandidate: sameNameCandidate ? { workload: sameNameCandidate.name, selector: sameNameCandidate.selector } : null
        }
      }));
    }

    rule = rules.ARCH_SERVICE_PORT_MISMATCH;
    if (enabled(rule, context, service.name) && matchedWorkloads.length === 1) {
      const workload = workloads.find(item => item.name === matchedWorkloads[0]);
      const mismatches = (service.ports || []).filter(port => !targetPortMatches(port, workload));
      const ports = containerPorts(workload);
      if (workload && mismatches.length > 0 && ports.length > 0) {
        const uniquePort = ports.length === 1 && (service.ports || []).length === 1 ? ports[0] : null;
        findings.push(makeFinding(rule, {
          category: "SERVICE_ROUTING",
          nodeId: workload.name,
          confidence: uniquePort ? 0.98 : 0.83,
          manualReview: !uniquePort,
          evidence: [
            `Service/${service.name} targetPort values do not match the exposed container ports on ${workload.kind}/${workload.name}.`,
            `Service ports: ${JSON.stringify(service.ports || [])}.`,
            `Container ports: ${JSON.stringify(ports)}.`
          ],
          facts: {
            serviceName: service.name,
            workloadName: workload.name,
            servicePorts: service.ports || [],
            containerPorts: ports,
            repairTargetPort: uniquePort?.port || null
          }
        }));
      }
    }
  }

  for (const cycle of findSynchronousCycles(evidence)) {
    const rule = rules.ARCH_CYCLIC_SYNCHRONOUS_DEPENDENCY;
    const nodeId = cycle[0];
    if (!enabled(rule, context, nodeId)) continue;
    findings.push(makeFinding(rule, {
      category: "SERVICE_FLOW",
      nodeId,
      edgeId: cycle.join("->"),
      confidence: 0.97,
      evidence: [`Synchronous dependency cycle detected: ${cycle.join(" -> ")}.`],
      facts: { cycle, affected: [...new Set(cycle)] }
    }));
  }

  for (const node of workloadNodes(evidence)) {
    const inventoryWorkload = workloads.find(item => item.name === node.id) || {};
    const fanIn = node.metrics?.fanIn || 0;
    const fanOut = node.metrics?.fanOut || 0;
    const onFlow = fanIn > 0 || fanOut > 0 || (node.publicExposure || []).length > 0;

    let rule = rules.ARCH_WORKLOAD_NO_SERVICE_ON_FLOW;
    if (enabled(rule, context, node.id) && onFlow && (node.services || []).length === 0) {
      findings.push(makeFinding(rule, {
        category: "SERVICE_FLOW",
        nodeId: node.id,
        confidence: 0.9,
        evidence: [`${node.kind}/${node.id} participates in ${fanIn + fanOut} dependency edge(s) but no Service selects it.`],
        facts: { fanIn, fanOut, selector: node.selector || {}, ports: containerPorts(inventoryWorkload) }
      }));
    }

    rule = rules.ARCH_MISSING_RESOURCE_GUARDS;
    if (enabled(rule, context, node.id) && onFlow && (!node.resources?.requests || !node.resources?.limits)) {
      findings.push(makeFinding(rule, {
        category: "RESOURCE_GOVERNANCE",
        nodeId: node.id,
        confidence: 0.99,
        evidence: [
          `${node.kind}/${node.id} is on an application traffic path.`,
          `Resource requests complete: ${Boolean(node.resources?.requests)}; limits complete: ${Boolean(node.resources?.limits)}.`
        ],
        facts: { hasRequests: Boolean(node.resources?.requests), hasLimits: Boolean(node.resources?.limits), fanIn, fanOut }
      }));
    }

    rule = rules.ARCH_MISSING_HEALTH_PROBES;
    if (enabled(rule, context, node.id) && onFlow && (!node.probes?.readiness || !node.probes?.liveness)) {
      findings.push(makeFinding(rule, {
        category: "HEALTH_DESIGN",
        nodeId: node.id,
        confidence: 0.99,
        evidence: [
          `${node.kind}/${node.id} is on an application traffic path.`,
          `Readiness probe complete: ${Boolean(node.probes?.readiness)}; liveness probe complete: ${Boolean(node.probes?.liveness)}.`
        ],
        facts: { readiness: Boolean(node.probes?.readiness), liveness: Boolean(node.probes?.liveness), fanIn, fanOut }
      }));
    }

    rule = rules.ARCH_HPA_WITHOUT_RESOURCE_REQUESTS;
    if (enabled(rule, context, node.id) && node.hpa?.present && !node.resources?.requests) {
      findings.push(makeFinding(rule, {
        category: "RESOURCE_GOVERNANCE",
        nodeId: node.id,
        confidence: 0.99,
        evidence: [`HPA/${node.hpa.name} targets ${node.kind}/${node.id}.`, "One or more workload containers have no resource requests."],
        facts: { hpaName: node.hpa.name, hasRequests: false }
      }));
    }

    rule = rules.ARCH_SINGLE_NODE_REPLICA_CONCENTRATION;
    const placement = node.podPlacement || {};
    if (enabled(rule, context, node.id) && Number(node.replicas || 0) >= 2 && fanIn >= 1 && Number(placement.podCount || 0) >= 2 && (placement.nodes || []).length < 2) {
      findings.push(makeFinding(rule, {
        category: "PLACEMENT_RESILIENCE",
        nodeId: node.id,
        confidence: 0.98,
        evidence: [`${node.kind}/${node.id} has ${node.replicas} replicas but all ${placement.podCount} observed pods are on ${(placement.nodes || []).join(", ") || "one unresolved node"}.`],
        facts: { replicas: node.replicas, podCount: placement.podCount, nodes: placement.nodes || [], upstream: node.metrics?.upstream || [] }
      }));
    }

    rule = rules.ARCH_ROLLOUT_RECONCILE_DRIFT;
    const rollout = node.rollout || {};
    const generationDrift = rollout.statusKnown && rollout.generation != null && rollout.observedGeneration != null && rollout.observedGeneration < rollout.generation;
    const replicaDrift = rollout.statusKnown && node.kind !== "DaemonSet" && (Number(rollout.updatedReplicas || 0) < Number(node.replicas || 0) || Number(rollout.readyReplicas || 0) < Number(node.replicas || 0));
    if (enabled(rule, context, node.id) && (generationDrift || replicaDrift)) {
      findings.push(makeFinding(rule, {
        category: "ROLLOUT_FLOW",
        nodeId: node.id,
        confidence: generationDrift ? 0.98 : 0.93,
        evidence: [
          `Desired generation ${rollout.generation ?? "unknown"}; observed generation ${rollout.observedGeneration ?? "unknown"}.`,
          `Updated replicas ${rollout.updatedReplicas || 0}/${node.replicas || 0}; ready replicas ${rollout.readyReplicas || 0}/${node.replicas || 0}.`
        ],
        facts: { kind: node.kind, generationDrift, replicaDrift, rollout, replicas: node.replicas }
      }));
    }

    rule = rules.ARCH_MISSING_REFERENCED_CONFIGMAP;
    const missingConfigMaps = (node.missingConfigMaps || []).filter(name => !configMaps.has(name));
    if (enabled(rule, context, node.id) && missingConfigMaps.length > 0) {
      findings.push(makeFinding(rule, {
        category: "CONFIG_FLOW",
        nodeId: node.id,
        confidence: 1,
        evidence: [`${node.kind}/${node.id} references missing ConfigMap(s): ${missingConfigMaps.join(", ")}.`],
        facts: { missingConfigMaps }
      }));
    }

    rule = rules.ARCH_MUTABLE_IMAGE_TAG;
    const mutableImages = (node.images || []).filter(imageIsMutable);
    if (enabled(rule, context, node.id) && mutableImages.length > 0) {
      findings.push(makeFinding(rule, {
        category: "IMAGE_GOVERNANCE",
        nodeId: node.id,
        confidence: 1,
        evidence: [`${node.kind}/${node.id} uses mutable or unpinned image reference(s): ${mutableImages.join(", ")}.`],
        facts: { mutableImages }
      }));
    }
  }

  const workloadMap = new Map(workloads.map(item => [item.name, item]));
  for (const pod of pods) {
    if (!pod.workloadName) continue;
    const workload = workloadMap.get(pod.workloadName);
    if (!workload) continue;
    const desired = (workload.images || []).map(normalizeImage);
    const running = (pod.images || []).map(normalizeImage);
    const drift = desired.length > 0 && running.some(image => !desired.includes(image));
    const rule = rules.ARCH_IMAGE_VERSION_DRIFT;
    if (enabled(rule, context, workload.name) && drift) {
      findings.push(makeFinding(rule, {
        category: "ROLLOUT_FLOW",
        nodeId: workload.name,
        confidence: 0.99,
        evidence: [`Pod/${pod.name} is running ${running.join(", ")}; ${workload.kind}/${workload.name} desires ${desired.join(", ")}.`],
        facts: { podName: pod.name, workloadName: workload.name, kind: workload.kind, desiredImages: desired, runningImages: running }
      }));
    }
  }

  return findings;
}

module.exports = { evaluate, findSynchronousCycles };
