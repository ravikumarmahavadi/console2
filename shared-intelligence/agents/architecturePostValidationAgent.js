"use strict";

function signature(finding) {
  return `${finding.nodeId || ""}|${finding.edgeId || ""}|${(finding.ruleIds || []).slice().sort().join(",")}`;
}

function validate(originalFinding, beforeFindings = [], afterFindings = [], connectorValidation = {}) {
  const originalRules = new Set(originalFinding.ruleIds || []);
  const remaining = afterFindings.filter(finding =>
    finding.nodeId === originalFinding.nodeId &&
    (finding.ruleIds || []).some(ruleId => originalRules.has(ruleId))
  );
  const before = new Set(beforeFindings.map(signature));
  const introducedHighRisk = afterFindings.filter(finding =>
    ["HIGH", "CRITICAL"].includes(finding.severity) && !before.has(signature(finding))
  );
  const resolvedRuleIds = [...originalRules].filter(ruleId => !remaining.some(finding => (finding.ruleIds || []).includes(ruleId)));
  const remainingRuleIds = [...new Set(remaining.flatMap(finding => finding.ruleIds || []).filter(ruleId => originalRules.has(ruleId)))];
  const success = connectorValidation.success !== false && remainingRuleIds.length === 0 && introducedHighRisk.length === 0;
  return {
    success,
    resolvedRuleIds,
    remainingRuleIds,
    introducedHighRisk: introducedHighRisk.map(finding => ({ nodeId: finding.nodeId, ruleIds: finding.ruleIds, severity: finding.severity })),
    output: success
      ? `Architecture validation passed. Resolved rules: ${resolvedRuleIds.join(", ") || "verified target state"}; no new HIGH/CRITICAL findings were introduced.`
      : `Architecture validation failed. Remaining rules: ${remainingRuleIds.join(", ") || "none"}; newly introduced HIGH/CRITICAL findings: ${introducedHighRisk.length}.`
  };
}

module.exports = { validate };
