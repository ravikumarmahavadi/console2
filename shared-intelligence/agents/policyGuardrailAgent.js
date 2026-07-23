"use strict";

const ALLOWED_ACTIONS = new Set([
  "NONE",
  "RESTART_DEPLOYMENT",
  "ROLLBACK_DEPLOYMENT",
  "SCALE_DEPLOYMENT",
  "SCALE_WORKLOAD",
  "APPLY_MANIFEST",
  "PATCH_SERVICE_TYPE",
  "PATCH_SERVICE_SELECTOR",
  "PATCH_SERVICE_PORT"
]);

function evaluate(context, recommendation, risk, request = {}) {
  const allowedNamespaces = String(process.env.ALLOWED_NAMESPACES || process.env.TOPOFLOW_ALLOWED_NAMESPACES || "dev").split(",").map(item => item.trim()).filter(Boolean);
  const namespaceAllowed = allowedNamespaces.includes(context.namespace) || allowedNamespaces.includes("*");
  const actionAllowed = ALLOWED_ACTIONS.has(recommendation.action);
  const evidenceComplete = request.rootCauseConfidence >= Number(process.env.MIN_AUTO_HEAL_CONFIDENCE || 0.8);
  const production = risk.production;
  const approvalRequired = recommendation.executionRequired && (recommendation.approvalRequired === true || production || risk.level !== "LOW" || process.env.REQUIRE_HEAL_APPROVAL !== "false");
  const approved = request.approved === true;
  const makerCheckerOk = !production || (approved && request.approvedBy && request.approvedBy !== context.requestedBy);
  const autoMode = String(process.env.HEALING_MODE || process.env.TOPOFLOW_HEALING_MODE || "MANUAL_APPROVAL").toUpperCase() === "AUTO_DEV";
  const canExecute = recommendation.executionRequired && namespaceAllowed && actionAllowed && evidenceComplete && (!approvalRequired || approved || (autoMode && !production && risk.level === "LOW")) && makerCheckerOk;

  const reasons = [];
  if (!namespaceAllowed) reasons.push(`Namespace ${context.namespace} is not in ALLOWED_NAMESPACES.`);
  if (!actionAllowed) reasons.push(`Action ${recommendation.action} is not allow-listed.`);
  if (!evidenceComplete) reasons.push("Root-cause confidence is below the auto-heal threshold.");
  if (approvalRequired && !approved && !(autoMode && !production && risk.level === "LOW")) reasons.push("Human approval is required.");
  if (!makerCheckerOk) reasons.push("Production maker-checker control is not satisfied.");
  if (!recommendation.executionRequired) reasons.push("No execution is required.");

  return { status: canExecute ? "APPROVED_TO_EXECUTE" : approvalRequired && !approved ? "WAITING_FOR_APPROVAL" : recommendation.executionRequired ? "BLOCKED" : "NO_ACTION", canExecute, approvalRequired, namespaceAllowed, actionAllowed, evidenceComplete, makerCheckerOk, reasons };
}

module.exports = { evaluate };
