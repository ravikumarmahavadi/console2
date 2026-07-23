"use strict";

const CHANGE_CLASS = {
  SCALE_DEPLOYMENT: "GOVERNED_RUNTIME_CHANGE",
  SCALE_WORKLOAD: "GOVERNED_RUNTIME_CHANGE",
  RESTART_DEPLOYMENT: "GOVERNED_RUNTIME_CHANGE",
  ROLLBACK_DEPLOYMENT: "GOVERNED_RUNTIME_CHANGE",
  APPLY_MANIFEST: "GOVERNED_CONFIGURATION_CHANGE",
  PATCH_SERVICE_TYPE: "GOVERNED_NETWORK_CHANGE",
  PATCH_SERVICE_SELECTOR: "GOVERNED_ROUTING_CHANGE",
  PATCH_SERVICE_PORT: "GOVERNED_ROUTING_CHANGE"
};

function plan(context, finding, recommendation, targetArchitecture) {
  const steps = (recommendation.executionPlan || []).map((step, index) => ({
    ...step,
    stepId: step.stepId || `STEP-${index + 1}`,
    order: index + 1,
    changeClass: CHANGE_CLASS[step.action] || "GOVERNED_CHANGE",
    dependsOn: index === 0 ? [] : [`STEP-${index}`],
    rollbackRequired: true,
    validationRequired: true
  }));
  const manualSteps = (recommendation.manualSteps || []).map((step, index) => ({
    ...step,
    stepId: step.stepId || `MANUAL-${index + 1}`,
    order: index + 1,
    changeClass: "GITOPS_OR_OWNER_REVIEW",
    rollbackRequired: false,
    validationRequired: true
  }));
  return {
    findingId: finding.id || null,
    namespace: context.namespace,
    mode: steps.length ? "APPROVAL_GATED_EXECUTION" : "RECOMMENDATION_ONLY",
    allOrNothing: true,
    steps,
    manualSteps,
    totalSteps: steps.length + manualSteps.length,
    executableSteps: steps.length,
    targetArchitecture,
    successCriteria: targetArchitecture?.acceptanceCriteria || []
  };
}

module.exports = { plan };
