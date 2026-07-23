"use strict";

const assert = require("assert");
const { createEvidence } = require("../shared-intelligence/models/evidence");
const correlation = require("../shared-intelligence/agents/signalCorrelationAgent");
const rca = require("../shared-intelligence/agents/rootCauseAnalysisAgent");
const recommendation = require("../shared-intelligence/agents/recommendationAgent");
const policy = require("../shared-intelligence/agents/policyGuardrailAgent");

const context = { service: "payment-api", namespace: "dev", environment: "dev", requestedBy: "maker", resourceMap: {} };
const evidence = [
  createEvidence({ source: "KUBERNETES", resourceType: "Pod", resourceName: "payment-api-x", service: "payment-api", namespace: "dev", status: "UNHEALTHY", severity: "HIGH", summary: "pod waiting: ImagePullBackOff", evidence: { waitingReasons: ["ImagePullBackOff"] } }),
  createEvidence({ source: "HARNESS", resourceType: "PipelineExecution", resourceName: "deploy", service: "payment-api", status: "FAILED", severity: "HIGH", summary: "deployment failed after new image" })
];
const correlated = correlation.correlate(evidence);
const rootCause = rca.analyze(context, evidence, correlated);
assert.strictEqual(rootCause.category, "IMAGE_FAILURE");
assert(rootCause.confidence >= 0.9);
const rec = recommendation.recommend(context, rootCause, evidence);
assert.strictEqual(rec.action, "ROLLBACK_DEPLOYMENT");
process.env.ALLOWED_NAMESPACES = "dev";
process.env.REQUIRE_HEAL_APPROVAL = "true";
const blocked = policy.evaluate(context, rec, { level: "MEDIUM", production: false }, { rootCauseConfidence: rootCause.confidence, approved: false });
assert.strictEqual(blocked.status, "WAITING_FOR_APPROVAL");
const approved = policy.evaluate(context, rec, { level: "MEDIUM", production: false }, { rootCauseConfidence: rootCause.confidence, approved: true, approvedBy: "checker" });
assert.strictEqual(approved.canExecute, true);
console.log("Shared intelligence tests passed");
