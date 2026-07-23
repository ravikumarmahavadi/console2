"use strict";
const { result } = require("../core/agentUtils");

const ROLE_VIEWS = {
  ENGINEER: ["toolFlow", "primaryFailure", "evidence", "rootCause", "recommendation", "approval", "validation"],
  MANAGER: ["serviceImpact", "incidentStatus", "owner", "approval", "recovery", "risk"],
  EXECUTIVE: ["platformHealth", "productionImpact", "customerRisk", "operationalRisk", "releaseConfidence"],
  GOVERNANCE: ["policyDecision", "approvalEvidence", "riskClassification", "changeReference", "audit", "rollbackEvidence"]
};

function analyze(input = {}) {
  const persona = String(input.persona || "ENGINEER").toUpperCase();
  const visibleSections = ROLE_VIEWS[persona] || ROLE_VIEWS.ENGINEER;
  return result("DevOpsExperienceAgent", input, {
    persona,
    density: persona === "ENGINEER" ? "COMPACT" : "COMFORTABLE",
    theme: input.theme || "ENTERPRISE_LIGHT",
    recommendedVisualization: input.primaryFailingTool ? "DELIVERY_SWIMLANE" : "PLATFORM_OVERVIEW",
    primaryTool: input.primaryFailingTool || null,
    visibleSections,
    accessibilityPolicy: { minimumBodyTextPx: 12, minimumContrastRatio: 4.5, keyboardNavigationRequired: true }
  });
}
module.exports = { analyze };
