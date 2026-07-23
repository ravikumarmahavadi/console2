"use strict";
const { number, result } = require("../core/agentUtils");

function analyze(input = {}) {
  const monthlyCost = number(input.monthlyCost, 0);
  const estimatedOptimizedCost = number(input.estimatedOptimizedCost, monthlyCost);
  const savings = Math.max(0, monthlyCost - estimatedOptimizedCost);
  const savingsPercent = monthlyCost > 0 ? Math.round((savings / monthlyCost) * 1000) / 10 : 0;
  return result("FinOpsOptimizationAgent", input, {
    monthlyCost,
    estimatedOptimizedCost,
    estimatedMonthlySavings: savings,
    estimatedSavingsPercent: savingsPercent,
    recommendations: input.recommendations || [],
    actionMode: "DRAFT_PR_AND_BENCHMARK_ONLY",
    autonomousProductionDeployment: false
  });
}
module.exports = { analyze };
