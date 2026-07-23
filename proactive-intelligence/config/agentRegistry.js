"use strict";

module.exports = {
  deployRisk: { enabledEnv: "DEPLOY_RISK_AGENT_ENABLED", module: "deployRiskScoringAgent" },
  architectureReality: { enabledEnv: "ARCHITECTURE_REALITY_AGENT_ENABLED", module: "architectureRealityDivergenceAgent" },
  exceptionDebt: { enabledEnv: "EXCEPTION_DEBT_AGENT_ENABLED", module: "exceptionDebtAgent" },
  intentDrift: { enabledEnv: "INTENT_DRIFT_AGENT_ENABLED", module: "intentDriftAgent" },
  resilienceSimulation: { enabledEnv: "RESILIENCE_SIMULATION_AGENT_ENABLED", module: "resilienceSimulationOrchestrator" },
  finOps: { enabledEnv: "FINOPS_OPTIMIZATION_AGENT_ENABLED", module: "finOpsOptimizationAgent" },
  operationalLoad: { enabledEnv: "OPERATIONAL_LOAD_AGENT_ENABLED", module: "operationalLoadAgent" },
  reliabilityPlanning: { enabledEnv: "RELIABILITY_PLANNING_AGENT_ENABLED", module: "reliabilityPlanningAgent" },
  devOpsExperience: { enabledEnv: "DEVOPS_EXPERIENCE_AGENT_ENABLED", module: "devOpsExperienceAgent" }
};
