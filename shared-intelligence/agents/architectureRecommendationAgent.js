"use strict";

function yamlString(value) {
  return String(value || "").replace(/'/g, "''");
}

function selectorLines(selector = {}, fallback) {
  const entries = Object.entries(selector || {}).slice(0, 8);
  return entries.length ? entries.map(([key, value]) => `      ${key}: '${yamlString(value)}'`).join("\n") : `      app: '${yamlString(fallback)}'`;
}

function pdbManifest(node, namespace) {
  return `apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: ${node.id}-pdb\n  namespace: ${namespace}\nspec:\n  minAvailable: 1\n  selector:\n    matchLabels:\n${selectorLines(node.selector || node.labels, node.id)}`;
}

function hpaManifest(node, namespace) {
  return `apiVersion: autoscaling/v2\nkind: HorizontalPodAutoscaler\nmetadata:\n  name: ${node.id}-hpa\n  namespace: ${namespace}\nspec:\n  scaleTargetRef:\n    apiVersion: apps/v1\n    kind: ${node.kind}\n    name: ${node.id}\n  minReplicas: 2\n  maxReplicas: 5\n  metrics:\n    - type: Resource\n      resource:\n        name: cpu\n        target:\n          type: Utilization\n          averageUtilization: 70`;
}

function networkPolicyManifest(namespace) {
  return `apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: default-deny-ingress-egress\n  namespace: ${namespace}\nspec:\n  podSelector: {}\n  policyTypes:\n    - Ingress\n    - Egress`;
}

function component(base, values) {
  return {
    connector: "KUBERNETES",
    namespace: base.namespace,
    service: Object.prototype.hasOwnProperty.call(values, "service") ? values.service : base.service,
    targetName: Object.prototype.hasOwnProperty.call(values, "targetName") ? values.targetName : (Object.prototype.hasOwnProperty.call(values, "service") ? values.service : base.targetName),
    targetKind: values.targetKind || base.targetKind,
    approvalRequired: values.executionRequired === true,
    ...values
  };
}

function recommendationsForRule(ruleId, context, finding, evidence) {
  const node = evidence.nodesById[finding.nodeId] || { id: finding.nodeId, kind: "Deployment", selector: {}, services: [] };
  const namespace = context.namespace;
  const base = { namespace, service: node.id, targetName: node.id, targetKind: node.kind };
  const facts = finding.facts || {};

  if (ruleId === "ARCH_SPOF_NO_REDUNDANCY") {
    const scaleAction = node.kind === "Deployment" ? "SCALE_DEPLOYMENT" : "SCALE_WORKLOAD";
    return [
      component(base, {
        action: scaleAction, executionRequired: true, parameters: { replicas: 2, targetKind: node.kind },
        summary: `Scale ${node.kind}/${node.id} to at least two replicas.`,
        rationale: "Remove the single-replica failure condition before the workload remains on a shared traffic path.",
        patch: `apiVersion: apps/v1\nkind: ${node.kind}\nmetadata:\n  name: ${node.id}\n  namespace: ${namespace}\nspec:\n  replicas: 2`,
        exactFix: `kubectl scale ${String(node.kind).toLowerCase()}/${node.id} -n ${namespace} --replicas=2`,
        gitOpsCommand: "Commit the replica change to the approved deployment repository."
      }),
      component(base, {
        action: "APPLY_MANIFEST", executionRequired: true, manifest: pdbManifest(node, namespace), parameters: { manifest: pdbManifest(node, namespace) },
        summary: `Add PodDisruptionBudget/${node.id}-pdb.`, rationale: "Keep at least one replica available during voluntary disruptions.",
        patch: pdbManifest(node, namespace), exactFix: `kubectl apply -f ${node.id}-pdb.yaml`, gitOpsCommand: `Commit ${node.id}-pdb.yaml through GitOps.`
      })
    ];
  }

  if (ruleId === "ARCH_NO_AUTOSCALING_ON_HOTPATH") {
    const manifest = hpaManifest(node, namespace);
    return [component(base, {
      action: "APPLY_MANIFEST", executionRequired: true, manifest, parameters: { manifest },
      summary: `Add a conservative HPA for ${node.id}.`,
      rationale: "A high fan-in workload needs bounded automatic capacity before fixed replicas become a bottleneck.",
      patch: manifest, exactFix: `kubectl apply -f ${node.id}-hpa.yaml`, gitOpsCommand: `Commit ${node.id}-hpa.yaml through GitOps.`
    })];
  }

  if (ruleId === "ARCH_UNPROTECTED_STATEFUL_HOTPATH") {
    const allowScale = String(process.env.ALLOW_STATEFUL_ARCHITECTURE_SCALE || "false").toLowerCase() === "true";
    if (!allowScale) {
      return [component(base, {
        action: "NONE", executionRequired: false,
        summary: `Add validated redundancy and disruption protection for StatefulSet/${node.id}.`,
        rationale: "Stateful scaling is not automatic by default because storage replication, quorum, and application semantics must be verified together. A partial PDB-only change would not resolve the single-replica architecture flaw.",
        patch: `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: ${node.id}
  namespace: ${namespace}
spec:
  replicas: 2
---
${pdbManifest(node, namespace)}`,
        exactFix: "Validate storage/quorum, then apply the replica and PDB changes through GitOps.",
        gitOpsCommand: "Review storage, quorum, backup, and recovery controls before committing both changes."
      })];
    }
    return [
      component(base, {
        action: "SCALE_WORKLOAD", executionRequired: true, parameters: { replicas: 2, targetKind: "StatefulSet" },
        summary: `Scale StatefulSet/${node.id} to two replicas.`, rationale: "Stateful scaling is explicitly enabled and remains approval-gated.",
        patch: `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: ${node.id}
  namespace: ${namespace}
spec:
  replicas: 2`,
        exactFix: `kubectl scale statefulset/${node.id} -n ${namespace} --replicas=2`, gitOpsCommand: "Commit the validated replica change through GitOps."
      }),
      component(base, {
        action: "APPLY_MANIFEST", executionRequired: true, manifest: pdbManifest(node, namespace), parameters: { manifest: pdbManifest(node, namespace) },
        summary: `Add disruption protection for StatefulSet/${node.id}.`, rationale: "Protect the shared stateful dependency during voluntary disruptions.",
        patch: pdbManifest(node, namespace), exactFix: `kubectl apply -f ${node.id}-pdb.yaml`, gitOpsCommand: `Commit ${node.id}-pdb.yaml through GitOps.`
      })
    ];
  }

  if (ruleId === "ARCH_PUBLIC_EXPOSURE_ON_CRITICAL_PATH") {
    const serviceName = node.publicExposure?.[0]?.name || node.services?.[0] || node.id;
    const patch = `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${serviceName}\n  namespace: ${namespace}\nspec:\n  type: ClusterIP`;
    return [component(base, {
      service: serviceName, targetName: serviceName, targetKind: "Service", action: "PATCH_SERVICE_TYPE", executionRequired: true,
      parameters: { serviceType: "ClusterIP" }, summary: `Remove direct public exposure from Service/${serviceName}.`,
      rationale: "Traffic should enter through an approved ingress or API gateway before reaching internal services.",
      patch, exactFix: `kubectl patch service/${serviceName} -n ${namespace} --type=merge -p '{"spec":{"type":"ClusterIP"}}'`,
      gitOpsCommand: "Commit the Service type and approved ingress/gateway configuration through GitOps."
    })];
  }

  if (ruleId === "ARCH_SERVICE_SELECTOR_NO_BACKEND") {
    const candidate = facts.repairCandidate;
    if (candidate?.selector && Object.keys(candidate.selector).length) {
      const selector = candidate.selector;
      const patch = `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${finding.nodeId}\n  namespace: ${namespace}\nspec:\n  selector:\n${Object.entries(selector).map(([key, value]) => `    ${key}: '${yamlString(value)}'`).join("\n")}`;
      return [component(base, {
        service: finding.nodeId, targetName: finding.nodeId, targetKind: "Service", action: "PATCH_SERVICE_SELECTOR", executionRequired: true,
        parameters: { selector, expectedWorkload: candidate.workload }, summary: `Repair Service/${finding.nodeId} selector to the uniquely matched workload labels.`,
        rationale: `The workload ${candidate.workload} is the unique same-name repair candidate and exposes ready pods.`, patch,
        exactFix: `kubectl patch service/${finding.nodeId} -n ${namespace} --type=merge -p '${JSON.stringify({ spec: { selector } })}'`,
        gitOpsCommand: "Commit the verified selector change through GitOps."
      })];
    }
    return [component(base, {
      action: "NONE", executionRequired: false, summary: `Repair Service/${finding.nodeId} selector after owner review.`,
      rationale: "No unique workload-label candidate can be proven from the live manifests, so an automatic selector change would be unsafe.",
      patch: "# Review Service.spec.selector against the intended workload pod labels.", exactFix: "Create a reviewed Service selector change through GitOps.", gitOpsCommand: "Commit the corrected selector after endpoint validation."
    })];
  }

  if (ruleId === "ARCH_SERVICE_PORT_MISMATCH") {
    const targetPort = Number(facts.repairTargetPort);
    const serviceName = facts.serviceName;
    if (serviceName && Number.isInteger(targetPort)) {
      const patch = `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${serviceName}\n  namespace: ${namespace}\nspec:\n  ports:\n    - targetPort: ${targetPort}`;
      return [component(base, {
        service: serviceName, targetName: serviceName, targetKind: "Service", action: "PATCH_SERVICE_PORT", executionRequired: true,
        parameters: { targetPort, expectedWorkload: facts.workloadName }, summary: `Align Service/${serviceName} targetPort with container port ${targetPort}.`,
        rationale: "The selected workload exposes exactly one verifiable container port, allowing a deterministic repair.", patch,
        exactFix: `kubectl patch service/${serviceName} -n ${namespace} --type=json -p='[{"op":"replace","path":"/spec/ports/0/targetPort","value":${targetPort}}]'`,
        gitOpsCommand: "Commit the verified Service port contract through GitOps."
      })];
    }
    return [component(base, {
      action: "NONE", executionRequired: false, summary: `Align Service/${serviceName || node.id} with the intended workload port.`,
      rationale: "Multiple or named container ports prevent a safe automatic choice.", patch: "# Review Service.spec.ports[].targetPort against container ports.",
      exactFix: "Create a reviewed Service port change through GitOps.", gitOpsCommand: "Commit the corrected port mapping after protocol tests."
    })];
  }

  if (["ARCH_ROLLOUT_RECONCILE_DRIFT", "ARCH_IMAGE_VERSION_DRIFT"].includes(ruleId)) {
    const executable = node.kind === "Deployment";
    return [component(base, {
      action: executable ? "RESTART_DEPLOYMENT" : "NONE", executionRequired: executable,
      summary: executable ? `Reconcile Deployment/${node.id} through a governed rollout restart.` : `Reconcile ${node.kind}/${node.id} through the approved delivery controller.`,
      rationale: executable ? "A restart re-creates pods from the current desired template and is validated before success is recorded." : "The existing Kubernetes connector intentionally limits automatic rollout recovery to Deployments.",
      patch: `# Desired workload image(s): ${(node.images || []).join(", ") || "review manifest"}`,
      exactFix: executable ? `kubectl rollout restart deployment/${node.id} -n ${namespace}` : "Use the approved GitOps/rollout controller and validate convergence.",
      gitOpsCommand: "Verify desired state in source control, then reconcile through the approved deployment pipeline."
    })];
  }

  if (ruleId === "ARCH_MISSING_NETWORK_SEGMENTATION") {
    const patch = networkPolicyManifest(namespace);
    const allow = String(process.env.ALLOW_ARCHITECTURE_NETWORKPOLICY_APPLY || "false").toLowerCase() === "true";
    return [component(base, {
      service: namespace, targetName: namespace, targetKind: "Namespace", action: allow ? "APPLY_MANIFEST" : "NONE", executionRequired: allow,
      manifest: allow ? patch : undefined, parameters: allow ? { manifest: patch } : {},
      summary: `Introduce explicit namespace traffic segmentation for ${namespace}.`,
      rationale: allow ? "NetworkPolicy application is explicitly enabled and remains approval-gated." : "Blind default-deny can break legitimate traffic, so automatic application is disabled until allowed paths are mapped and tested.",
      patch, exactFix: `kubectl apply -f ${namespace}-network-policy.yaml`, gitOpsCommand: "Map required traffic, test in a lower environment, and commit NetworkPolicies through GitOps."
    })];
  }

  const manual = {
    ARCH_TIGHT_COUPLING: ["Introduce bounded timeouts, retries, circuit breakers, and an asynchronous boundary where appropriate.", "Application/service-mesh configuration must be owner-reviewed.", "# Example\ntimeout: 2s\nretry:\n  attempts: 2\ncircuitBreaker:\n  failureThreshold: 5"],
    ARCH_CYCLIC_SYNCHRONOUS_DEPENDENCY: ["Break the synchronous dependency cycle.", "Move one direction to an event or queue boundary and preserve idempotency.", `# Cycle: ${(facts.cycle || []).join(" -> ")}`],
    ARCH_WORKLOAD_NO_SERVICE_ON_FLOW: [`Add a stable ClusterIP Service for ${node.id}.`, "The service name, port contract, and ownership require owner review.", `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${node.id}\n  namespace: ${namespace}\nspec:\n  type: ClusterIP\n  selector:\n${Object.entries(node.selector || {}).map(([key, value]) => `    ${key}: '${yamlString(value)}'`).join("\n") || `    app: '${node.id}'`}`],
    ARCH_MISSING_RESOURCE_GUARDS: [`Add measured resource requests and limits for ${node.id}.`, "The console will not invent CPU or memory values without workload measurements.", "resources:\n  requests:\n    cpu: <measured-baseline>\n    memory: <measured-baseline>\n  limits:\n    cpu: <approved-limit>\n    memory: <approved-limit>"],
    ARCH_MISSING_HEALTH_PROBES: [`Add application-aware probes for ${node.id}.`, "Probe paths, ports, and startup timing must be verified with the service owner.", "readinessProbe:\n  httpGet:\n    path: <verified-readiness-path>\n    port: <verified-port>\nlivenessProbe:\n  httpGet:\n    path: <verified-liveness-path>\n    port: <verified-port>"],
    ARCH_HPA_WITHOUT_RESOURCE_REQUESTS: [`Add resource requests before relying on HPA for ${node.id}.`, "Utilization-based HPA requires reliable request baselines.", "resources:\n  requests:\n    cpu: <measured-baseline>\n    memory: <measured-baseline>"],
    ARCH_SINGLE_NODE_REPLICA_CONCENTRATION: [`Spread ${node.id} replicas across failure domains.`, "Topology keys and scheduling constraints must match the cluster design.", "topologySpreadConstraints:\n  - maxSkew: 1\n    topologyKey: kubernetes.io/hostname\n    whenUnsatisfiable: ScheduleAnyway\n    labelSelector:\n      matchLabels: <workload-selector>"],
    ARCH_MISSING_REFERENCED_CONFIGMAP: [`Restore the missing ConfigMap(s) for ${node.id}.`, "Configuration content cannot be reconstructed safely from a missing reference.", `# Missing ConfigMaps: ${(facts.missingConfigMaps || []).join(", ")}`],
    ARCH_MUTABLE_IMAGE_TAG: [`Pin ${node.id} to an immutable image tag or digest.`, "Image identity must come from the approved build and promotion process.", `# Mutable images: ${(facts.mutableImages || []).join(", ")}`]
  }[ruleId];

  if (manual) return [component(base, {
    action: "NONE", executionRequired: false, summary: manual[0], rationale: manual[1], patch: manual[2],
    exactFix: "Create a reviewed GitOps/application change.", gitOpsCommand: "Commit the approved target-state change through the delivery pipeline."
  })];

  return [];
}

function dedupeComponents(items = []) {
  const seen = new Set();
  return items.filter(item => {
    const key = `${item.action}|${item.targetKind}|${item.targetName}|${item.manifest || ""}|${JSON.stringify(item.parameters || {})}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function recommend(context, finding, evidence) {
  const components = dedupeComponents((finding.ruleIds || []).flatMap(ruleId => recommendationsForRule(ruleId, context, finding, evidence)));
  const executable = components.filter(item => item.executionRequired);
  const manual = components.filter(item => !item.executionRequired);
  const primary = executable[0] || manual[0] || component({ namespace: context.namespace, service: finding.nodeId, targetName: finding.nodeId, targetKind: "Deployment" }, {
    action: "NONE", executionRequired: false, summary: "No safe architecture change was selected.", rationale: "The evidence does not map to a governed action.", patch: "", exactFix: null, gitOpsCommand: null
  });
  const summaries = [...new Set(components.map(item => item.summary).filter(Boolean))];
  const rationale = [...new Set(components.map(item => item.rationale).filter(Boolean))];
  const patches = components.filter(item => item.patch).map((item, index) => `# Step ${index + 1}: ${item.summary}\n${item.patch}`);
  const exact = executable.map(item => item.exactFix).filter(Boolean);
  const gitOps = components.map(item => item.gitOpsCommand).filter(Boolean);

  return {
    ...primary,
    action: primary.action || "NONE",
    executionRequired: executable.length > 0,
    approvalRequired: executable.length > 0,
    summary: summaries.join(" ") || primary.summary,
    rationale: rationale.join(" ") || primary.rationale,
    patch: patches.join("\n---\n"),
    exactFix: exact.length ? exact.join(" && ") : primary.exactFix,
    gitOpsCommand: [...new Set(gitOps)].join(" ") || primary.gitOpsCommand,
    executionPlan: executable.map((item, index) => ({ ...item, stepId: `STEP-${index + 1}`, order: index + 1 })),
    manualSteps: manual.map((item, index) => ({ ...item, stepId: `MANUAL-${index + 1}`, order: index + 1 }))
  };
}

module.exports = { recommend, recommendationsForRule };
