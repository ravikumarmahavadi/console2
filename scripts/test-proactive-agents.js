"use strict";
const assert = require("assert");
const service = require("../proactive-intelligence/services/agentService");

const statuses = service.status();
assert.strictEqual(statuses.length, 9, "Expected nine proactive agents");

const deploy = service.run("deployRisk", {
  service: "payment-api",
  historicalIncidentCorrelation: 90,
  serviceCriticality: 90,
  changeComplexity: 70,
  testCoverageRisk: 60,
  runtimeHealthRisk: 40,
  errorBudgetRisk: 80,
  releaseTimingRisk: 50,
  dependencyBlastRadius: 70,
  rollbackReadinessRisk: 20
});
assert.ok(deploy.score >= 60, "Deploy risk score should be elevated");

const architecture = service.run("architectureReality", {
  documentedArchitecture: { path: "gateway" },
  declaredArchitecture: { path: "gateway" },
  observedArchitecture: { path: "direct" }
});
assert.strictEqual(architecture.divergenceDetected, true);

const resilience = service.run("resilienceSimulation", {
  environment: "PROD",
  hypotheses: ["pod loss"]
});
assert.strictEqual(resilience.productionBlocked, true);

const experience = service.run("devOpsExperience", { persona: "ENGINEER", primaryFailingTool: "JENKINS" });
assert.ok(experience.visibleSections.includes("rootCause"));

console.log("PASS: 9 proactive agents registered and core safety behavior validated.");
