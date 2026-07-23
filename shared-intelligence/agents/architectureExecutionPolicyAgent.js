"use strict";

const policyGuardrailAgent = require("./policyGuardrailAgent");

function unique(items) { return [...new Set(items.filter(Boolean))]; }

function evaluate(context, remediationPlan, risk, request = {}, safety = { safe: true, blockers: [] }) {
  const steps = remediationPlan.steps || [];
  if (!steps.length) {
    return {
      status: "NO_ACTION", canExecute: false, approvalRequired: false,
      namespaceAllowed: true, actionAllowed: true, evidenceComplete: true, makerCheckerOk: true,
      reasons: ["No governed automatic architecture action is available; use the generated GitOps or owner-review steps."], stepPolicies: []
    };
  }

  const stepPolicies = steps.map(step => ({
    stepId: step.stepId,
    action: step.action,
    policy: policyGuardrailAgent.evaluate(context, { ...step, executionRequired: true, approvalRequired: true }, risk, request)
  }));
  const allPolicies = stepPolicies.map(item => item.policy);
  const reasons = unique([
    ...(safety.blockers || []),
    ...stepPolicies.flatMap(item => item.policy.reasons.map(reason => `${item.stepId}: ${reason}`))
  ]);
  const canExecute = safety.safe !== false && allPolicies.every(policy => policy.canExecute);
  const waiting = allPolicies.some(policy => policy.status === "WAITING_FOR_APPROVAL");
  const status = canExecute ? "APPROVED_TO_EXECUTE" : waiting && safety.safe !== false ? "WAITING_FOR_APPROVAL" : "BLOCKED";
  return {
    status,
    canExecute,
    approvalRequired: allPolicies.some(policy => policy.approvalRequired),
    namespaceAllowed: allPolicies.every(policy => policy.namespaceAllowed),
    actionAllowed: allPolicies.every(policy => policy.actionAllowed),
    evidenceComplete: allPolicies.every(policy => policy.evidenceComplete),
    makerCheckerOk: allPolicies.every(policy => policy.makerCheckerOk),
    reasons,
    stepPolicies
  };
}

module.exports = { evaluate };
