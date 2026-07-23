"use strict";

const assert = require("assert");
const flowAgent = require("../shared-intelligence/agents/architectureFlowAnalysisAgent");
const correlationAgent = require("../shared-intelligence/agents/architectureCorrelationAgent");
const recommendationAgent = require("../shared-intelligence/agents/architectureRecommendationAgent");
const targetStateAgent = require("../shared-intelligence/agents/architectureTargetStateAgent");
const remediationPlanAgent = require("../shared-intelligence/agents/architectureRemediationPlanAgent");
const safetyAgent = require("../shared-intelligence/agents/architectureSafetyAgent");

function node(id, overrides = {}) {
  return {
    id, name: id, namespace: "flow-test", kind: "Deployment", replicas: 1,
    selector: { app: id }, services: [], images: [`${id}:1.0.0`],
    containers: [{ name: id, ports: [{ name: "http", port: 8080, protocol: "HTTP" }] }],
    resources: { requests: true, limits: true }, probes: { readiness: true, liveness: true },
    hpa: { present: false }, pdb: { present: false }, publicExposure: [],
    missingConfigMaps: [], podPlacement: { nodes: ["node-a"], podCount: 1 },
    rollout: { statusKnown: true, generation: 1, observedGeneration: 1, updatedReplicas: 1, readyReplicas: 1 },
    metrics: { fanIn: 0, fanOut: 0, upstream: [], downstream: [], centrality: 0 },
    ...overrides
  };
}

const brokenNode = node("broken-service", { metrics: { fanIn: 1, fanOut: 0, upstream: ["caller"], downstream: [], centrality: 0.3 } });
const aNode = node("service-a", {
  replicas: 2,
  services: ["port-service"],
  images: ["service-a:2.0.0"],
  podPlacement: { nodes: ["node-a"], podCount: 2 },
  rollout: { statusKnown: true, generation: 3, observedGeneration: 2, updatedReplicas: 1, readyReplicas: 1 },
  metrics: { fanIn: 1, fanOut: 1, upstream: ["service-b"], downstream: ["service-b"], centrality: 0.8 }
});
const bNode = node("service-b", { metrics: { fanIn: 1, fanOut: 1, upstream: ["service-a"], downstream: ["service-a"], centrality: 0.8 } });
const callerNode = node("caller", { services: ["caller"], metrics: { fanIn: 0, fanOut: 1, upstream: [], downstream: ["broken-service"], centrality: 0.3 } });

const evidence = {
  graph: {
    nodes: [brokenNode, aNode, bNode, callerNode],
    edges: [
      { id: "caller->broken", from: "caller", to: "broken-service", protocol: "HTTP", synchronous: true },
      { id: "a->b", from: "service-a", to: "service-b", protocol: "HTTP", synchronous: true },
      { id: "b->a", from: "service-b", to: "service-a", protocol: "gRPC", synchronous: true }
    ]
  },
  nodesById: Object.fromEntries([brokenNode, aNode, bNode, callerNode].map(item => [item.id, item])),
  inventory: {
    workloads: [
      { name: "broken-service", kind: "Deployment", selector: { app: "broken-service" }, labels: { app: "broken-service" }, containers: brokenNode.containers, images: brokenNode.images, resources: brokenNode.resources, probes: brokenNode.probes },
      { name: "service-a", kind: "Deployment", selector: { app: "service-a" }, labels: { app: "service-a" }, containers: aNode.containers, images: aNode.images, resources: aNode.resources, probes: aNode.probes },
      { name: "service-b", kind: "Deployment", selector: { app: "service-b" }, labels: { app: "service-b" }, containers: bNode.containers, images: bNode.images, resources: bNode.resources, probes: bNode.probes },
      { name: "caller", kind: "Deployment", selector: { app: "caller" }, labels: { app: "caller" }, containers: callerNode.containers, images: callerNode.images, resources: callerNode.resources, probes: callerNode.probes }
    ],
    services: [
      { name: "broken-service", selector: { app: "wrong-label" }, matchedWorkloads: [], matchedPods: [], readyPods: [], ports: [{ port: 80, targetPort: 8080, protocol: "HTTP" }] },
      { name: "port-service", selector: { app: "service-a" }, matchedWorkloads: ["service-a"], matchedPods: ["service-a-pod-1", "service-a-pod-2"], readyPods: ["service-a-pod-1"], ports: [{ port: 80, targetPort: 9999, protocol: "HTTP" }] }
    ],
    pods: [
      { name: "broken-service-pod", workloadName: "broken-service", ready: true, images: ["broken-service:1.0.0"], nodeName: "node-b" },
      { name: "service-a-pod-1", workloadName: "service-a", ready: true, images: ["service-a:1.0.0"], nodeName: "node-a" },
      { name: "service-a-pod-2", workloadName: "service-a", ready: true, images: ["service-a:1.0.0"], nodeName: "node-a" }
    ],
    configMaps: [], ingresses: [], networkPolicies: []
  },
  namespaceFacts: { workloadCount: 4, serviceCount: 2, podCount: 3 }
};

const context = { namespace: "flow-test", environment: "dev", requestedBy: "Architecture Analyzer" };
const raw = flowAgent.evaluate(evidence, context);
const ruleIds = new Set(raw.map(item => item.ruleId));
for (const expected of [
  "ARCH_SERVICE_SELECTOR_NO_BACKEND",
  "ARCH_SERVICE_PORT_MISMATCH",
  "ARCH_CYCLIC_SYNCHRONOUS_DEPENDENCY",
  "ARCH_SINGLE_NODE_REPLICA_CONCENTRATION",
  "ARCH_ROLLOUT_RECONCILE_DRIFT",
  "ARCH_IMAGE_VERSION_DRIFT"
]) assert(ruleIds.has(expected), `Expected ${expected}`);

const correlated = correlationAgent.correlate(raw);
const selectorFinding = correlated.find(item => item.ruleIds.includes("ARCH_SERVICE_SELECTOR_NO_BACKEND"));
assert(selectorFinding, "Expected correlated selector finding");
const target = targetStateAgent.forFinding(context, selectorFinding, evidence);
const recommendation = recommendationAgent.recommend(context, selectorFinding, evidence);
const plan = remediationPlanAgent.plan(context, selectorFinding, recommendation, target);
const safety = safetyAgent.assess(context, plan, evidence);
assert.strictEqual(plan.steps[0].action, "PATCH_SERVICE_SELECTOR");
assert.strictEqual(safety.safe, true, `Expected selector repair to be safe: ${safety.blockers.join(" ")}`);

const portFinding = correlated.find(item => item.ruleIds.includes("ARCH_SERVICE_PORT_MISMATCH"));
const portRecommendation = recommendationAgent.recommend(context, portFinding, evidence);
assert.strictEqual(portRecommendation.executionPlan[0].action, "PATCH_SERVICE_PORT");
assert.strictEqual(portRecommendation.executionPlan[0].parameters.targetPort, 8080);

console.log(`Architecture flow issue test passed: ${raw.length} deterministic flags across service, network, resource, placement, rollout, and image flows; safe selector and port repair plans generated.`);
