"use strict";
const { clamp, number, riskLevel, result } = require("../core/agentUtils");

function analyze(input = {}) {
  const factors = {
    historicalIncidentCorrelation: clamp(number(input.historicalIncidentCorrelation, 0)),
    serviceCriticality: clamp(number(input.serviceCriticality, 0)),
    changeComplexity: clamp(number(input.changeComplexity, 0)),
    testCoverageRisk: clamp(number(input.testCoverageRisk, 0)),
    runtimeHealthRisk: clamp(number(input.runtimeHealthRisk, 0)),
    errorBudgetRisk: clamp(number(input.errorBudgetRisk, 0)),
    releaseTimingRisk: clamp(number(input.releaseTimingRisk, 0)),
    dependencyBlastRadius: clamp(number(input.dependencyBlastRadius, 0)),
    rollbackReadinessRisk: clamp(number(input.rollbackReadinessRisk, 0))
  };
  const score = Math.round(
    factors.historicalIncidentCorrelation * 0.25 +
    factors.serviceCriticality * 0.15 +
    factors.changeComplexity * 0.10 +
    factors.testCoverageRisk * 0.10 +
    factors.runtimeHealthRisk * 0.10 +
    factors.errorBudgetRisk * 0.10 +
    factors.releaseTimingRisk * 0.05 +
    factors.dependencyBlastRadius * 0.10 +
    factors.rollbackReadinessRisk * 0.05
  );
  return result("DeployRiskScoringAgent", input, {
    score,
    risk: riskLevel(score),
    factors,
    decision: score >= 80 ? "BLOCK_OR_REQUIRE_CHECKER" : score >= 60 ? "REQUIRE_APPROVAL" : score >= 35 ? "REQUIRE_REVIEW" : "STANDARD_CONTROLS"
  });
}
module.exports = { analyze };
