"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const { ArchitectureOrchestrator } = require("../shared-intelligence/orchestrators/architectureOrchestrator");
const { KubernetesConnector } = require("../shared-intelligence/connectors/kubernetesConnector");

const generatedFiles = [
  path.join(__dirname, "..", "data", "architecture-findings.json"),
  path.join(__dirname, "..", "data", "shared-intelligence-audit.jsonl")
];
const fileBackups = new Map(generatedFiles.map(filePath => [filePath, fs.existsSync(filePath) ? fs.readFileSync(filePath) : null]));
const originalEnv = { ALLOWED_NAMESPACES: process.env.ALLOWED_NAMESPACES, REQUIRE_HEAL_APPROVAL: process.env.REQUIRE_HEAL_APPROVAL };

function restoreTestArtifacts() {
  for (const [filePath, contents] of fileBackups.entries()) {
    if (contents === null) { try { fs.unlinkSync(filePath); } catch {} }
    else fs.writeFileSync(filePath, contents);
  }
  if (originalEnv.ALLOWED_NAMESPACES === undefined) delete process.env.ALLOWED_NAMESPACES;
  else process.env.ALLOWED_NAMESPACES = originalEnv.ALLOWED_NAMESPACES;
  if (originalEnv.REQUIRE_HEAL_APPROVAL === undefined) delete process.env.REQUIRE_HEAL_APPROVAL;
  else process.env.REQUIRE_HEAL_APPROVAL = originalEnv.REQUIRE_HEAL_APPROVAL;
}

function deployment(name, dependencies = "", replicas = 1) {
  return {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name, namespace: "jobs-demo", annotations: dependencies ? { "topoflow.io/dependencies": dependencies } : {} },
    spec: { replicas, selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } }, spec: { containers: [{ name, image: `${name}:1.0.0`, ports: [{ name: "http", containerPort: 9080 }], resources: { requests: { cpu: "50m", memory: "64Mi" }, limits: { cpu: "250m", memory: "256Mi" } }, readinessProbe: { httpGet: { path: "/health", port: 9080 } }, livenessProbe: { httpGet: { path: "/health", port: 9080 } } }] } } },
    status: { observedGeneration: 1, readyReplicas: replicas, availableReplicas: replicas, updatedReplicas: replicas }
  };
}

function statefulSet(name, dependencies = "", replicas = 1, port = 9092) {
  return {
    apiVersion: "apps/v1", kind: "StatefulSet",
    metadata: { name, namespace: "jobs-demo", annotations: dependencies ? { "topoflow.io/dependencies": dependencies } : {} },
    spec: { replicas, serviceName: name, selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } }, spec: { containers: [{ name, image: `${name}:1.0.0`, ports: [{ name, containerPort: port }], resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { cpu: "500m", memory: "512Mi" } }, readinessProbe: { tcpSocket: { port } }, livenessProbe: { tcpSocket: { port } } }] } } },
    status: { observedGeneration: 1, readyReplicas: replicas, availableReplicas: replicas, updatedReplicas: replicas }
  };
}


function replicaSet(name) {
  return {
    apiVersion: "apps/v1", kind: "ReplicaSet", metadata: { name: `${name}-rs`, namespace: "jobs-demo", ownerReferences: [{ kind: "Deployment", name, controller: true }] },
    spec: { replicas: 1, template: { spec: { containers: [{ name, image: `${name}:1.0.0` }] } } }, status: { readyReplicas: 1, availableReplicas: 1 }
  };
}

function pod(name, kind = "Deployment") {
  const owner = kind === "StatefulSet" ? { kind, name, controller: true } : { kind: "ReplicaSet", name: `${name}-rs`, controller: true };
  return {
    apiVersion: "v1", kind: "Pod", metadata: { name: `${name}-pod`, namespace: "jobs-demo", labels: { app: name }, ownerReferences: [owner] },
    spec: { nodeName: "demo-node", containers: [{ name, image: `${name}:1.0.0`, resources: { requests: { cpu: "50m", memory: "64Mi" }, limits: { cpu: "250m", memory: "256Mi" } } }] },
    status: { phase: "Running", containerStatuses: [{ name, ready: true, restartCount: 0, imageID: `docker-pullable://${name}@sha256:123` }] }
  };
}

function service(name, port = 9080, type = "ClusterIP") {
  return { apiVersion: "v1", kind: "Service", metadata: { name, namespace: "jobs-demo" }, spec: { type, selector: { app: name }, ports: [{ name: port === 9080 ? "http" : "tcp", port, targetPort: port }] } };
}

const fixture = {
  deployments: [
    deployment("recruiter", "coreapi:http:9080"),
    deployment("jobposting", "coreapi:http:9080"),
    deployment("crawler", "coreapi:http:9080"),
    deployment("coreapi", "elasticsearch:tcp:9200"),
    deployment("loader", "kafka:tcp:9092")
  ],
  statefulsets: [statefulSet("elasticsearch", "", 1, 9200), statefulSet("kafka", "zookeeper:tcp:2181", 1, 9092), statefulSet("zookeeper", "", 1, 2181)],
  daemonsets: [],
  services: [service("recruiter", 9080, "LoadBalancer"), service("jobposting"), service("crawler"), service("coreapi"), service("loader", 50051), service("elasticsearch", 9200), service("kafka", 9092), service("zookeeper", 2181)],
  ingresses: [], pdbs: [], hpas: [], networkpolicies: [], configmaps: [],
  replicasets: ["recruiter", "jobposting", "crawler", "coreapi", "loader"].map(replicaSet),
  pods: [pod("recruiter"), pod("jobposting"), pod("crawler"), pod("coreapi"), pod("loader"), pod("elasticsearch", "StatefulSet"), pod("kafka", "StatefulSet"), pod("zookeeper", "StatefulSet")]
};

class MockKubernetesConnector {
  constructor() { this.name = "KUBERNETES"; this.executed = []; }
  async json(args) {
    const resource = args[1];
    const key = { deployments: "deployments", statefulsets: "statefulsets", daemonsets: "daemonsets", services: "services", ingresses: "ingresses", poddisruptionbudgets: "pdbs", horizontalpodautoscalers: "hpas", networkpolicies: "networkpolicies", configmaps: "configmaps", pods: "pods", replicasets: "replicasets" }[resource];
    if (!key) return { success: false, error: `Unsupported mock resource ${resource}`, data: null };
    return { success: true, data: { items: fixture[key] } };
  }
  async captureState(action) { return { namespace: action.namespace, service: action.service, replicas: 1, targetKind: action.targetKind }; }
  async executeAction(action) {
    this.executed.push(action);
    if (["SCALE_DEPLOYMENT", "SCALE_WORKLOAD"].includes(action.action)) {
      const list = action.targetKind === "StatefulSet" ? fixture.statefulsets : fixture.deployments;
      const workload = list.find(item => item.metadata.name === action.targetName);
      if (workload) {
        const replicas = Number(action.parameters?.replicas || 2);
        workload.spec.replicas = replicas;
        workload.status ||= {};
        workload.status.readyReplicas = replicas;
        workload.status.availableReplicas = replicas;
        workload.status.updatedReplicas = replicas;
        workload.status.observedGeneration = workload.metadata.generation || 1;
      }
    }
    if (action.action === "APPLY_MANIFEST") {
      const docs = [];
      yaml.loadAll(action.manifest || action.parameters?.manifest || "", doc => { if (doc) docs.push(doc); });
      for (const doc of docs) {
        const map = { PodDisruptionBudget: "pdbs", HorizontalPodAutoscaler: "hpas", NetworkPolicy: "networkpolicies" };
        const key = map[doc.kind];
        if (key && !fixture[key].some(item => item.metadata?.name === doc.metadata?.name)) fixture[key].push(doc);
      }
    }
    return { success: true, action: action.action, command: action.exactFix || "mock" };
  }
  async validateAction() { return { success: true, output: "mock validation passed" }; }
  async rollbackAction() { return { success: true }; }
}

(async () => {
  try {
  process.env.ALLOWED_NAMESPACES = "jobs-demo";
  process.env.REQUIRE_HEAL_APPROVAL = "true";
  const connector = new MockKubernetesConnector();
  const registry = { get(name) { return String(name).toUpperCase() === "KUBERNETES" ? connector : null; } };
  const orchestrator = new ArchitectureOrchestrator(registry);
  const analysis = await orchestrator.analyzeArchitecture({ namespace: "jobs-demo", environment: "dev", requestedBy: "Architecture Analyzer" });

  assert.strictEqual(analysis.graph.nodes.length, 8, "Expected eight architecture nodes");
  assert.strictEqual(analysis.inventory.workloads.length, 8, "Expected workload inventory for architecture filters");
  assert.strictEqual(analysis.inventory.services.length, 8, "Expected service inventory for architecture filters");
  assert.strictEqual(analysis.inventory.pods.length, 8, "Expected pod inventory for architecture filters");
  assert.strictEqual(analysis.inventory.replicaSets.length, 5, "Expected ReplicaSet inventory for rollout flow");
  const architectureHtml = fs.readFileSync(path.join(__dirname, "..", "architecture-view.html"), "utf8");
  for (const requiredId of ["projectSelect", "environmentSelect", "clusterSelect", "workloadSelect", "serviceSelect", "podSelect", "flowSelect"]) assert(architectureHtml.includes(`id="${requiredId}"`), `Missing architecture filter ${requiredId}`);
  for (const flowValue of ["service", "network", "resource", "rollout"]) assert(architectureHtml.includes(`value="${flowValue}"`), `Missing architecture flow ${flowValue}`);
  assert(analysis.graph.edges.some(edge => edge.from === "recruiter" && edge.to === "coreapi"), "Expected recruiter -> coreapi dependency");
  const coreFinding = analysis.findings.find(item => item.nodeId === "coreapi" && item.ruleIds.includes("ARCH_SPOF_NO_REDUNDANCY"));
  assert(coreFinding, "Expected SPOF finding for coreapi");
  assert(coreFinding.ruleIds.includes("ARCH_NO_AUTOSCALING_ON_HOTPATH"), "Expected correlated no-autoscaling finding for coreapi");
  assert.strictEqual(coreFinding.policy.status, "WAITING_FOR_APPROVAL");
  assert(coreFinding.remediationPlan.steps.length >= 3, "Expected scale, PDB, and HPA remediation steps");
  assert(coreFinding.targetArchitecture.recommendedFlow.length > 0, "Expected target architecture guidance");
  assert(analysis.architectureHealth && Number.isFinite(analysis.architectureHealth.score), "Expected architecture health score");
  assert(analysis.bestArchitecture?.recommendedPattern, "Expected best architecture pattern");
  assert(analysis.findings.some(item => item.ruleIds.includes("ARCH_MISSING_NETWORK_SEGMENTATION")), "Expected namespace NetworkPolicy finding");

  const applied = await orchestrator.applyFix(coreFinding.id, { namespace: "jobs-demo", environment: "dev", approved: true, approvedBy: "Architecture Reviewer", requestedBy: "Architecture Analyzer", refresh: false });
  assert.strictEqual(applied.success, true, "Expected governed architecture fix to validate");
  assert.strictEqual(connector.executed[0].action, "SCALE_DEPLOYMENT");
  assert(connector.executed.some(item => item.action === "APPLY_MANIFEST"), "Expected governed manifest steps");
  class GovernedConnector extends KubernetesConnector {
    constructor() { super(); this.calls = []; }
    async kubectl(args) { this.calls.push(args); return { success: true, stdout: 'applied', stderr: '' }; }
  }
  const governed = new GovernedConnector();
  const hpaManifest = 'apiVersion: autoscaling/v2\nkind: HorizontalPodAutoscaler\nmetadata:\n  name: coreapi-hpa\n  namespace: jobs-demo\nspec:\n  scaleTargetRef:\n    apiVersion: apps/v1\n    kind: Deployment\n    name: coreapi\n  minReplicas: 2\n  maxReplicas: 5';
  const applyResult = await governed.executeAction({ namespace: 'jobs-demo', service: 'coreapi', targetName: 'coreapi', action: 'APPLY_MANIFEST', manifest: hpaManifest });
  assert.strictEqual(applyResult.success, true, 'Expected governed HPA manifest to be accepted');
  await assert.rejects(() => governed.executeAction({ namespace: 'jobs-demo', service: 'coreapi', action: 'APPLY_MANIFEST', manifest: 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: forbidden\n  namespace: jobs-demo' }), /not allow-listed/);
  await assert.rejects(() => governed.executeAction({ namespace: 'jobs-demo', service: 'recruiter', action: 'PATCH_SERVICE_TYPE', parameters: { serviceType: 'LoadBalancer' } }), /only change a Service to ClusterIP/);
  await assert.rejects(() => governed.executeAction({ namespace: 'jobs-demo', service: 'coreapi', action: 'PATCH_SERVICE_SELECTOR', parameters: { selector: {} } }), /between one and eight labels/);
  await assert.rejects(() => governed.executeAction({ namespace: 'jobs-demo', service: 'coreapi', action: 'PATCH_SERVICE_PORT', parameters: { targetPort: 70000 } }), /outside the allowed range/);

  console.log(`Architecture self-healing pipeline test passed: ${analysis.graph.nodes.length} architecture nodes, ${analysis.inventory.pods.length} pod inventory items, ${analysis.graph.edges.length} edges, ${analysis.findings.length} findings, multi-step governed remediation, post-change architecture validation, 7 cascading filters, and 4 live flow modes. Governed connector restrictions passed.`);
  } finally {
    restoreTestArtifacts();
  }
})().catch(error => { console.error(error); process.exit(1); });
