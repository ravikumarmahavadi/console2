"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { ConnectorRegistry } = require("../shared-intelligence/core/connectorRegistry");
const { EnterpriseConnectorRegistry } = require("../enterprise-intelligence/connectors/enterpriseConnectorRegistry");
const { ProjectArchitectureOrchestrator } = require("../shared-intelligence/architecture-v2/projectArchitectureOrchestrator");
const { validateArchitectureEvidence, createArchitectureEvidence } = require("../shared-intelligence/schemas/projectArchitectureEvidenceSchema");
const graphViews = require("../shared-intelligence/architecture-v2/architectureGraphViews");
const { validateArchitectureChange } = require("../shared-intelligence/architecture-v2/postChangeArchitectureValidationAgent");
const snapshotStore = require("../shared-intelligence/architecture-v2/architectureSnapshotStore");

const snapshotDir = path.join(snapshotStore.ROOT, "test-project-1");
const backup = fs.existsSync(snapshotDir) ? fs.readFileSync(path.join(snapshotDir, "index.jsonl")) : null;
const backupFiles = fs.existsSync(snapshotDir) ? fs.readdirSync(snapshotDir).map(name => [name, fs.readFileSync(path.join(snapshotDir, name))]) : [];

function list(items) { return { success: true, data: { items } }; }

class MockKubernetesConnector {
  constructor() { this.name = "KUBERNETES"; this.capabilities = ["json"]; }
  isEnabled() { return true; }
  async kubectl() { return { success: true, stdout: "order-api-pod 12m 64Mi", stderr: "" }; }
  async json(args) {
    const resource = args[1];
    const deployment = {
      apiVersion: "apps/v1", kind: "Deployment",
      metadata: { name: "order-api", namespace: "demo-selfheal", generation: 1, uid: "dep-1" },
      spec: { replicas: 2, selector: { matchLabels: { app: "order-api" } }, template: { metadata: { labels: { app: "order-api" } }, spec: { containers: [{ name: "order-api", image: "yourdockerhubuser/order-api:1.0.0", ports: [{ name: "http", containerPort: 3000 }], resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { cpu: "500m", memory: "512Mi" } }, readinessProbe: { httpGet: { path: "/health", port: 3000 } }, livenessProbe: { httpGet: { path: "/health", port: 3000 } } }] } } },
      status: { observedGeneration: 1, readyReplicas: 2, availableReplicas: 2, updatedReplicas: 2 }
    };
    const service = { apiVersion: "v1", kind: "Service", metadata: { name: "order-api", namespace: "demo-selfheal", uid: "svc-1" }, spec: { type: "ClusterIP", selector: { app: "order-api" }, ports: [{ name: "http", port: 80, targetPort: 3000 }] } };
    const pods = [1, 2].map(index => ({ apiVersion: "v1", kind: "Pod", metadata: { name: `order-api-pod-${index}`, namespace: "demo-selfheal", labels: { app: "order-api" }, ownerReferences: [{ kind: "ReplicaSet", name: "order-api-rs", controller: true }] }, spec: { nodeName: `node-${index}`, containers: [{ name: "order-api", image: "yourdockerhubuser/order-api:1.0.0" }] }, status: { phase: "Running", containerStatuses: [{ name: "order-api", ready: true, restartCount: 0, imageID: "docker-pullable://order-api@sha256:abc" }] } }));
    const rs = { apiVersion: "apps/v1", kind: "ReplicaSet", metadata: { name: "order-api-rs", namespace: "demo-selfheal", ownerReferences: [{ kind: "Deployment", name: "order-api", controller: true }] }, spec: { replicas: 2 }, status: { readyReplicas: 2 } };
    const pdb = { apiVersion: "policy/v1", kind: "PodDisruptionBudget", metadata: { name: "order-api-pdb", namespace: "demo-selfheal" }, spec: { minAvailable: 1, selector: { matchLabels: { app: "order-api" } } } };
    const hpa = { apiVersion: "autoscaling/v2", kind: "HorizontalPodAutoscaler", metadata: { name: "order-api-hpa", namespace: "demo-selfheal" }, spec: { scaleTargetRef: { apiVersion: "apps/v1", kind: "Deployment", name: "order-api" }, minReplicas: 2, maxReplicas: 5 } };
    const np = { apiVersion: "networking.k8s.io/v1", kind: "NetworkPolicy", metadata: { name: "order-api-policy", namespace: "demo-selfheal" }, spec: { podSelector: { matchLabels: { app: "order-api" } }, policyTypes: ["Ingress", "Egress"] } };
    const map = {
      deployments: [deployment], statefulsets: [], daemonsets: [], services: [service], ingresses: [],
      poddisruptionbudgets: [pdb], horizontalpodautoscalers: [hpa], networkpolicies: [np], configmaps: [], pods, replicasets: [rs]
    };
    return list(map[resource] || []);
  }
}

function restore() {
  fs.rmSync(snapshotDir, { recursive: true, force: true });
  if (backupFiles.length) {
    fs.mkdirSync(snapshotDir, { recursive: true });
    for (const [name, contents] of backupFiles) fs.writeFileSync(path.join(snapshotDir, name), contents);
  } else if (backup) {
    fs.mkdirSync(snapshotDir, { recursive: true });
    fs.writeFileSync(path.join(snapshotDir, "index.jsonl"), backup);
  }
}

(async () => {
  try {
    process.env.PROJECT_ARCHITECTURE_V2_ENABLED = "true";
    const schemaSample = createArchitectureEvidence({ projectId: "test-project-1", source: "TEST", sourceType: "OBSERVED", collector: "test", entity: { id: "service:test", name: "test", type: "SERVICE" } });
    assert.strictEqual(validateArchitectureEvidence(schemaSample).valid, true, "Common evidence schema must validate generated evidence");

    const registry = new ConnectorRegistry([new MockKubernetesConnector()]);
    const enterpriseRegistry = new EnterpriseConnectorRegistry([]);
    const orchestrator = new ProjectArchitectureOrchestrator({ registry, enterpriseRegistry });
    const projects = orchestrator.projects();
    assert(projects.some(item => item.id === "test-project-1"), "Project-scoped service mappings must expose test-project-1");

    const analysis = await orchestrator.analyze("test-project-1", { persist: true, reason: "AUTOMATED_TEST" });
    assert.strictEqual(analysis.success, true);
    assert.strictEqual(analysis.project.id, "test-project-1");
    assert(analysis.graph.nodes.length > 10, "Unified graph should combine documented, declared, pipeline, Kubernetes and runtime evidence");
    assert(analysis.graph.edges.length > 8, "Unified graph should include cross-tool relationships");
    assert(analysis.graph.nodes.some(node => node.sources.includes("KUBERNETES")), "Kubernetes project collector must contribute observed nodes");
    assert(analysis.graph.nodes.some(node => node.sources.includes("GITHUB")), "GitHub declared collector must contribute nodes");
    assert(analysis.graph.edges.some(edge => edge.sources.includes("OPENTELEMETRY")), "Runtime dependency collector must contribute observed edges");
    assert(analysis.coverage.domains.find(item => item.id === "KUBERNETES").status === "VERIFIED", "Kubernetes coverage should be verified with successful live evidence");
    assert(Number.isFinite(analysis.risk.score) && analysis.risk.basis, "Risk analysis must show score and basis");
    assert(analysis.findings.every(item => item.remediationRoute && item.remediationRoute.autoExecute === false), "Every finding must route to a governed non-automatic remediation channel");
    assert(analysis.divergence && analysis.divergence.comparisons, "Architecture reality divergence agent must receive real graph evidence");

    for (const mode of ["service", "network", "data", "delivery"]) {
      const flow = graphViews.view(analysis.graph, mode);
      assert.strictEqual(flow.mode, mode);
      assert(Array.isArray(flow.nodes) && Array.isArray(flow.edges));
    }
    assert(graphViews.view(analysis.graph, "data").edges.some(edge => edge.to.startsWith("data:")), "Data-flow projection must contain datastore or queue relationships");

    const chain = orchestrator.verifySnapshots("test-project-1");
    assert.strictEqual(chain.valid, true, "Historical snapshot hash chain must validate");
    assert(chain.recordCount >= 1, "Historical analysis snapshot must be stored");

    const targetFinding = analysis.findings[0];
    const afterForValidation = { ...analysis, findings: analysis.findings.filter(item => item.id !== targetFinding.id) };
    const sameValidation = validateArchitectureChange({ before: analysis, after: afterForValidation, findingIds: [targetFinding.id] });
    assert.strictEqual(sameValidation.success, true, "Post-change validation should pass when the targeted finding is resolved without coverage regression");

    console.log(`Project Architecture V2 test passed: ${analysis.graph.nodes.length} nodes, ${analysis.graph.edges.length} edges, ${analysis.findings.length} findings, ${analysis.coverage.coveragePercent}% coverage, risk ${analysis.risk.level}/${analysis.risk.score}.`);
  } finally {
    restore();
  }
})().catch(error => { restore(); console.error(error); process.exit(1); });
