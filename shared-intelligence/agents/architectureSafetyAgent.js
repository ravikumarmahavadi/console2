"use strict";

function unique(items) { return [...new Set(items.filter(Boolean))]; }

function ingressBackends(evidence) {
  return new Set((evidence.inventory?.ingresses || []).flatMap(ingress => (ingress.backends || []).map(item => item.service)));
}

function assess(context, remediationPlan, evidence) {
  const blockers = [];
  const warnings = [];
  const ingressServices = ingressBackends(evidence);
  const maxSteps = Number(process.env.MAX_ARCHITECTURE_PLAN_STEPS || 6);
  if ((remediationPlan.steps || []).length > maxSteps) blockers.push(`Architecture plan has more than ${maxSteps} executable steps.`);

  for (const step of remediationPlan.steps || []) {
    if (step.namespace !== context.namespace) blockers.push(`${step.stepId} targets a different namespace.`);
    if (step.action === "SCALE_WORKLOAD" && step.targetKind === "StatefulSet" && String(process.env.ALLOW_STATEFUL_ARCHITECTURE_SCALE || "false").toLowerCase() !== "true") {
      blockers.push(`${step.stepId}: automatic StatefulSet scaling is disabled until storage and quorum behavior are explicitly approved.`);
    }
    if (step.action === "PATCH_SERVICE_TYPE" && !ingressServices.has(step.targetName) && String(process.env.ALLOW_DIRECT_EXPOSURE_REMOVAL_WITHOUT_INGRESS || "false").toLowerCase() !== "true") {
      blockers.push(`${step.stepId}: Service/${step.targetName} has no verified Ingress backend; changing it to ClusterIP could remove required access.`);
    }
    if (step.action === "PATCH_SERVICE_SELECTOR") {
      const service = (evidence.inventory?.services || []).find(item => item.name === step.targetName);
      const expected = step.parameters?.expectedWorkload;
      const workload = (evidence.inventory?.workloads || []).find(item => item.name === expected);
      const readyPods = (evidence.inventory?.pods || []).filter(pod => pod.workloadName === expected && pod.ready);
      if (!service || !workload || readyPods.length === 0) blockers.push(`${step.stepId}: selector repair does not have one verified workload with a ready pod.`);
      if (JSON.stringify(workload?.selector || {}) !== JSON.stringify(step.parameters?.selector || {})) blockers.push(`${step.stepId}: approved selector does not match the live workload selector.`);
    }
    if (step.action === "PATCH_SERVICE_PORT") {
      const target = Number(step.parameters?.targetPort);
      const workload = (evidence.inventory?.workloads || []).find(item => item.name === step.parameters?.expectedWorkload);
      const ports = (workload?.containers || []).flatMap(container => container.ports || []).map(port => Number(port.port)).filter(Number.isInteger);
      if (!Number.isInteger(target) || !ports.includes(target)) blockers.push(`${step.stepId}: targetPort ${step.parameters?.targetPort} is not exposed by the verified workload.`);
      if (ports.length !== 1) blockers.push(`${step.stepId}: more than one container port exists; automatic port selection is ambiguous.`);
    }
    if (step.action === "APPLY_MANIFEST" && /kind:\s*HorizontalPodAutoscaler/i.test(String(step.manifest || ""))) {
      const workload = (evidence.inventory?.workloads || []).find(item => item.name === step.targetName);
      if (!workload?.resources?.requests) blockers.push(`${step.stepId}: HPA application is blocked because the target workload does not have complete resource requests.`);
    }
    if (step.action === "APPLY_MANIFEST" && /kind:\s*NetworkPolicy/i.test(String(step.manifest || "")) && String(process.env.ALLOW_ARCHITECTURE_NETWORKPOLICY_APPLY || "false").toLowerCase() !== "true") {
      blockers.push(`${step.stepId}: automatic NetworkPolicy application is disabled until allowed traffic has been mapped and tested.`);
    }
    if (["RESTART_DEPLOYMENT", "ROLLBACK_DEPLOYMENT"].includes(step.action)) warnings.push(`${step.stepId}: rollout recovery can temporarily reduce capacity and therefore remains approval-gated.`);
  }

  return {
    safe: blockers.length === 0,
    blockers: unique(blockers),
    warnings: unique(warnings),
    checkedAt: new Date().toISOString(),
    executionPath: "policyGuardrailAgent -> kubernetesConnector -> validation -> rollback -> audit"
  };
}

module.exports = { assess };
