"use strict";

function list(items = []) {
  return items.length ? items.join(", ") : "no resolved services";
}

function deterministicNarrative(context, finding, node) {
  const narratives = [];
  for (const ruleId of finding.ruleIds || []) {
    if (ruleId === "ARCH_SPOF_NO_REDUNDANCY") narratives.push(`${node.id} has only ${node.replicas} replica(s) and no PodDisruptionBudget, while ${list(node.metrics?.upstream)} depend on it. A voluntary disruption or single pod/node failure can therefore interrupt several callers.`);
    if (ruleId === "ARCH_NO_AUTOSCALING_ON_HOTPATH") narratives.push(`${node.id} is a high fan-in dependency for ${node.metrics?.fanIn || 0} callers, but no HorizontalPodAutoscaler targets it. Traffic growth can exhaust fixed capacity before operators react.`);
    if (ruleId === "ARCH_TIGHT_COUPLING") narratives.push(`${node.id} makes synchronous calls to ${node.metrics?.fanOut || 0} downstream services, and the manifests contain no verifiable timeout or circuit-breaker evidence. One slow dependency can hold resources and propagate latency or failure upstream.`);
    if (ruleId === "ARCH_UNPROTECTED_STATEFUL_HOTPATH") narratives.push(`${node.id} is a stateful dependency used by ${node.metrics?.fanIn || 0} services, but it has ${node.replicas} replica(s)${node.pdb?.present ? "" : " and no PodDisruptionBudget"}. Maintenance or a single failure can remove a shared stateful capability from multiple services.`);
    if (ruleId === "ARCH_PUBLIC_EXPOSURE_ON_CRITICAL_PATH") narratives.push(`${node.id} is publicly exposed through ${(node.publicExposure || []).map(item => `${item.name}/${item.type}`).join(", ")} and also leads to internal dependencies (${list(node.metrics?.downstream)}). The public entry point increases the attack and failure surface of an internal traffic path.`);
    if (ruleId === "ARCH_MISSING_NETWORK_SEGMENTATION") narratives.push(`Namespace ${context.namespace} contains multiple workloads but no NetworkPolicy. By default, pods can communicate broadly, so compromise or accidental traffic from one workload can reach others without namespace-level segmentation controls.`);
    if (ruleId === "ARCH_SERVICE_SELECTOR_NO_BACKEND") narratives.push(`Service/${finding.nodeId} has a selector that resolves to no intended workload or ready pod. The Kubernetes Service exists, but its routing contract cannot produce healthy endpoints, so callers reach an empty traffic path.`);
    if (ruleId === "ARCH_SERVICE_PORT_MISMATCH") narratives.push(`Service/${finding.facts?.serviceName || finding.nodeId} forwards to a targetPort that is not exposed by ${finding.facts?.workloadName || finding.nodeId}. Traffic reaches the Service abstraction but cannot be delivered to the application container port.`);
    if (ruleId === "ARCH_CYCLIC_SYNCHRONOUS_DEPENDENCY") narratives.push(`The synchronous request path forms a cycle (${(finding.facts?.cycle || []).join(" -> ")}). Latency, retries, or failure can circulate through the same services and amplify into a cascading incident.`);
    if (ruleId === "ARCH_WORKLOAD_NO_SERVICE_ON_FLOW") narratives.push(`${node.id} participates in application dependency edges but has no stable Kubernetes Service abstraction. Callers may depend on pod identity or an undocumented route that is not readiness-aware or stable across rollouts.`);
    if (ruleId === "ARCH_MISSING_RESOURCE_GUARDS") narratives.push(`${node.id} is on a live dependency path but does not have complete CPU and memory requests/limits. Scheduling, capacity planning, and autoscaling decisions therefore lack reliable resource boundaries.`);
    if (ruleId === "ARCH_MISSING_HEALTH_PROBES") narratives.push(`${node.id} is on a live traffic path but does not have complete readiness and liveness probes. Kubernetes cannot reliably stop routing to an unready application or recover a stuck process.`);
    if (ruleId === "ARCH_HPA_WITHOUT_RESOURCE_REQUESTS") narratives.push(`${node.id} has an HPA but incomplete resource requests. Utilization-based scaling cannot use a dependable baseline, so scaling may be ineffective or misleading.`);
    if (ruleId === "ARCH_SINGLE_NODE_REPLICA_CONCENTRATION") narratives.push(`${node.id} has multiple replicas but they are concentrated on one Kubernetes node. A single node failure can remove every replica and defeat the intended redundancy.`);
    if (ruleId === "ARCH_ROLLOUT_RECONCILE_DRIFT") narratives.push(`${node.id} desired generation or replica state has not fully converged into updated, ready pods. The config/rollout flow is incomplete, leaving desired and running architecture out of sync.`);
    if (ruleId === "ARCH_IMAGE_VERSION_DRIFT") narratives.push(`${node.id} has running pod images that differ from the workload desired image. The rollout flow is inconsistent, so different replicas may execute different code or configuration expectations.`);
    if (ruleId === "ARCH_MISSING_REFERENCED_CONFIGMAP") narratives.push(`${node.id} references ConfigMap(s) that do not exist in namespace ${context.namespace}. The desired configuration flow is broken before the workload can consume its expected settings.`);
    if (ruleId === "ARCH_MUTABLE_IMAGE_TAG") narratives.push(`${node.id} uses a mutable or unpinned image reference. The same manifest can resolve to different image content over time, weakening deterministic rollout, rollback, and audit evidence.`);
  }
  return narratives.join(" ");
}

async function phraseWithOpenRouter(text, finding) {
  if (process.env.ARCHITECTURE_LLM_NARRATIVE !== "true" || (finding.ruleIds || []).length < 2) return null;
  const apiKey = process.env.OPENROUTER_API_KEY || process.env.INSFORGE_API_KEY || process.env.K8S_AI_OPENROUTER_API_KEY;
  if (!apiKey || typeof fetch !== "function") return null;
  const base = (process.env.OPENROUTER_BASE_URL || process.env.INSFORGE_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");
  const model = process.env.OPENROUTER_MODEL || process.env.INSFORGE_MODEL || process.env.K8S_AI_OPENROUTER_MODEL || "openai/gpt-4o-mini";
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 180, messages: [
        { role: "system", content: "Rewrite the supplied Kubernetes architecture root cause in plain English. Use only supplied facts. Do not add causes, products, metrics, or fixes." },
        { role: "user", content: text }
      ] })
    });
    if (!response.ok) return null;
    const payload = await response.json();
    return String(payload.choices?.[0]?.message?.content || "").trim() || null;
  } catch { return null; }
}

async function analyze(context, finding, evidence) {
  const node = evidence.nodesById[finding.nodeId] || { id: finding.nodeId, metrics: {}, publicExposure: [], pdb: {} };
  const deterministic = deterministicNarrative(context, finding, node);
  const phrased = await phraseWithOpenRouter(deterministic, finding);
  return {
    rootCause: phrased || deterministic,
    confidence: finding.confidence,
    exact: finding.confidence >= 0.9 && finding.manualReview !== true,
    supportingEvidence: finding.evidence,
    missingEvidence: finding.manualReview ? ["Application-level timeout/circuit-breaker configuration or service-mesh policy"] : [],
    source: phrased ? "Deterministic evidence + optional OpenRouter phrasing" : "Deterministic architecture evidence"
  };
}

module.exports = { analyze };
