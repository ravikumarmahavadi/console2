"use strict";
const { number, result } = require("../core/agentUtils");

function analyze(input = {}) {
  const errorBudgetRemaining = Math.max(0, Math.min(100, number(input.errorBudgetRemaining, 100)));
  const plannedFeatures = Math.max(0, Math.floor(number(input.plannedFeatures, 0)));
  const activeReliabilityRisks = Math.max(0, Math.floor(number(input.activeReliabilityRisks, 0)));
  const capacityFactor = errorBudgetRemaining >= 60 ? 1 : errorBudgetRemaining >= 30 ? .66 : errorBudgetRemaining >= 15 ? .33 : 0;
  const recommendedFeatureCapacity = Math.max(0, Math.floor(plannedFeatures * capacityFactor));
  return result("ReliabilityPlanningAgent", input, {
    errorBudgetRemaining,
    plannedFeatures,
    activeReliabilityRisks,
    recommendedFeatureCapacity,
    reliabilityWorkRequired: activeReliabilityRisks > 0 || errorBudgetRemaining < 30,
    recommendation: `Commit up to ${recommendedFeatureCapacity} feature(s) and reserve capacity for reliability work`,
    automaticRoadmapChange: false
  });
}
module.exports = { analyze };
