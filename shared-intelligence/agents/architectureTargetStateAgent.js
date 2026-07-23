"use strict";

const TARGETS = {
  ARCH_SPOF_NO_REDUNDANCY: {
    flow: "Callers -> ClusterIP Service -> at least two workload replicas distributed across failure domains",
    controls: ["PodDisruptionBudget", "readiness validation", "replica distribution"]
  },
  ARCH_NO_AUTOSCALING_ON_HOTPATH: {
    flow: "Multiple callers -> stable Service -> HPA-managed workload -> ready pods",
    controls: ["resource requests", "HorizontalPodAutoscaler", "capacity validation"]
  },
  ARCH_TIGHT_COUPLING: {
    flow: "Caller -> bounded synchronous dependencies, with asynchronous boundaries for long-running or failure-prone work",
    controls: ["timeouts", "bounded retries", "circuit breakers", "queue/event boundary"]
  },
  ARCH_UNPROTECTED_STATEFUL_HOTPATH: {
    flow: "Services -> stable stateful Service -> redundant StatefulSet replicas with disruption and storage recovery controls",
    controls: ["PodDisruptionBudget", "replication", "backup/restore validation", "failure-domain spread"]
  },
  ARCH_PUBLIC_EXPOSURE_ON_CRITICAL_PATH: {
    flow: "External client -> approved Ingress/API gateway -> internal ClusterIP Service -> workloads",
    controls: ["authentication", "TLS", "rate limiting", "NetworkPolicy"]
  },
  ARCH_MISSING_NETWORK_SEGMENTATION: {
    flow: "Explicitly allowed ingress/egress paths only; all other namespace traffic denied",
    controls: ["default-deny design", "explicit allow policies", "lower-environment connectivity tests"]
  },
  ARCH_SERVICE_SELECTOR_NO_BACKEND: {
    flow: "Caller -> Service DNS -> selector -> at least one ready pod owned by the intended workload",
    controls: ["selector validation", "endpoint validation", "readiness validation"]
  },
  ARCH_SERVICE_PORT_MISMATCH: {
    flow: "Caller port -> Service port -> verified targetPort -> exposed container port",
    controls: ["port contract", "endpoint test", "protocol validation"]
  },
  ARCH_CYCLIC_SYNCHRONOUS_DEPENDENCY: {
    flow: "Acyclic request path, with event/queue boundaries where bidirectional coordination is required",
    controls: ["dependency ownership", "timeouts", "idempotency", "dead-letter handling"]
  },
  ARCH_WORKLOAD_NO_SERVICE_ON_FLOW: {
    flow: "Caller -> stable ClusterIP Service -> selected workload pods",
    controls: ["Service DNS", "selector ownership", "readiness-aware routing"]
  },
  ARCH_MISSING_RESOURCE_GUARDS: {
    flow: "Scheduler -> measured requests -> workload pods, with bounded limits and HPA inputs",
    controls: ["CPU requests", "memory requests", "safe limits", "observability-based tuning"]
  },
  ARCH_MISSING_HEALTH_PROBES: {
    flow: "Service -> readiness-qualified pods; kubelet -> application-aware liveness checks",
    controls: ["readiness endpoint", "liveness endpoint", "startup allowance"]
  },
  ARCH_HPA_WITHOUT_RESOURCE_REQUESTS: {
    flow: "Metrics -> HPA -> workload with complete resource requests -> scaled pods",
    controls: ["resource requests", "metrics availability", "min/max replica bounds"]
  },
  ARCH_SINGLE_NODE_REPLICA_CONCENTRATION: {
    flow: "Service -> replicas spread across nodes/zones -> independent failure domains",
    controls: ["topology spread constraints", "pod anti-affinity", "PDB"]
  },
  ARCH_ROLLOUT_RECONCILE_DRIFT: {
    flow: "GitOps desired state -> workload generation -> ReplicaSet/ControllerRevision -> ready pods",
    controls: ["generation convergence", "rollout timeout", "rollback", "post-change validation"]
  },
  ARCH_IMAGE_VERSION_DRIFT: {
    flow: "Approved immutable image -> workload desired state -> every running pod on the same approved version",
    controls: ["immutable tag/digest", "rollout validation", "image provenance"]
  },
  ARCH_MISSING_REFERENCED_CONFIGMAP: {
    flow: "GitOps ConfigMap -> workload reference -> mounted/env configuration -> validated pod startup",
    controls: ["configuration ownership", "schema validation", "deployment ordering"]
  },
  ARCH_MUTABLE_IMAGE_TAG: {
    flow: "Build artifact -> immutable tag/digest -> GitOps manifest -> deterministic rollout",
    controls: ["immutable image reference", "signature/provenance", "promotion policy"]
  }
};

function forFinding(context, finding, evidence) {
  const entries = (finding.ruleIds || []).map(ruleId => ({ ruleId, ...(TARGETS[ruleId] || {}) })).filter(item => item.flow);
  const node = evidence.nodesById?.[finding.nodeId] || null;
  return {
    scope: finding.nodeId?.startsWith("namespace:") ? context.namespace : finding.nodeId,
    currentFlow: node ? {
      callers: node.metrics?.upstream || [],
      node: node.id,
      dependencies: node.metrics?.downstream || [],
      services: node.services || []
    } : { namespace: context.namespace },
    recommendedFlow: entries.map(item => item.flow),
    requiredControls: [...new Set(entries.flatMap(item => item.controls || []))],
    acceptanceCriteria: [
      "The original architecture rule no longer fires on fresh live evidence.",
      "No new HIGH or CRITICAL architecture finding is introduced.",
      "The Kubernetes connector validation succeeds and the audit chain records the outcome."
    ]
  };
}

function summarize(context, findings = []) {
  const controls = [...new Set(findings.flatMap(finding => finding.targetArchitecture?.requiredControls || []))];
  return {
    namespace: context.namespace,
    findingCount: findings.length,
    recommendedPattern: "External traffic enters through an approved gateway, services route only to ready workloads, workloads have measured resources and health probes, critical dependencies are redundant and distributed, network paths are explicitly allowed, and GitOps desired state converges to immutable running images.",
    priorityControls: controls.slice(0, 12)
  };
}

module.exports = { forFinding, summarize };
