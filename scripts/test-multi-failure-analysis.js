"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

process.env.ENTERPRISE_INTELLIGENCE_ENABLED = "true";
process.env.ENTERPRISE_OBSERVER_ENABLED = "true";
process.env.ENTERPRISE_REMEDIATION_ENABLED = "true";
process.env.ENTERPRISE_ALLOW_MOCK_EXECUTION = "true";
process.env.ENTERPRISE_REQUIRE_APPROVAL = "true";
process.env.ENTERPRISE_MIN_INDEPENDENT_SOURCES = "2";
process.env.ENTERPRISE_MIN_RCA_CONFIDENCE = "0.80";

const { EnterpriseSupervisorOrchestrator } = require("../enterprise-intelligence/orchestrators/enterpriseSupervisorOrchestrator");

const files = [
  "enterprise-incidents.json",
  "enterprise-approvals.json",
  "shared-intelligence-audit.jsonl",
  "enterprise-notifications.json"
].map(name => path.join(__dirname, "..", "data", name));
const snapshots = new Map(files.map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
function restore() {
  for (const [file, contents] of snapshots) {
    if (contents == null) { try { fs.unlinkSync(file); } catch {} }
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents); }
  }
}

(async () => {
  try {
    for (const file of files) { try { fs.unlinkSync(file); } catch {} }
    const orchestrator = new EnterpriseSupervisorOrchestrator();
    const status = await orchestrator.status();
    assert.strictEqual(status.agents.length, 15, "Expected failure decomposition and causal graph agents in the enterprise path");

    const blockedChain = await orchestrator.analyze({
      mockScenario: "github-workflow-failure", source: "MOCK", title: "GitHub failure", message: "Required check failed",
      service: "payment-api", environment: "PRE", namespace: "project1-pre-cluster1", requestedBy: "Maker One"
    });
    assert.strictEqual(blockedChain.failureDecomposition.issueGroupCount, 1);
    assert.strictEqual(blockedChain.groupAnalyses[0].issueGroup.primaryTool, "GITHUB_ENTERPRISE");
    assert.ok(blockedChain.groupAnalyses[0].issueGroup.blockedTools.includes("JENKINS"));
    assert.strictEqual(blockedChain.failureDecomposition.separateApprovalsRequired, false);

    const causal = await orchestrator.analyze({
      mockScenario: "harness-k8s-image-causal-chain", source: "MOCK", title: "Harness rollout failed", message: "Image pull failed during rollout",
      service: "order-api", environment: "PRE", namespace: "demo-selfheal", pipelineProvider: "HARNESS", requestedBy: "Maker One"
    });
    assert.strictEqual(causal.failureDecomposition.issueGroupCount, 1, "Harness timeout and Kubernetes image error should be one causal issue group");
    assert.strictEqual(causal.rootCause.primaryHypothesis.causeType, "IMAGE_OR_REGISTRY_FAILURE");
    assert.strictEqual(causal.groupAnalyses[0].issueGroup.primaryTool, "KUBERNETES");
    assert.ok(causal.groupAnalyses[0].issueGroup.symptomTools.includes("HARNESS"));
    assert.ok(causal.causalGraph.edges.some(edge => edge.relationship === "CAUSED_OR_PROPAGATED_TO"));

    let multi = await orchestrator.analyze({
      mockScenario: "multi-layer-independent-failures", source: "MOCK", title: "Multiple failures on order-api", message: "GitHub, Harness and Kubernetes failures detected",
      service: "order-api", environment: "PRE", namespace: "demo-selfheal", pipelineProvider: "HARNESS", requestedBy: "Maker One"
    });
    assert.strictEqual(multi.failureDecomposition.issueGroupCount, 3, "Three independent failures must be separated");
    assert.strictEqual(multi.failureDecomposition.separateApprovalsRequired, true);
    assert.strictEqual(multi.governance.canExecutePlan, false);
    assert.strictEqual(multi.governance.status, "MULTI_ISSUE_APPROVAL_REQUIRED");
    assert.deepStrictEqual(new Set(multi.groupAnalyses.map(group => group.rca.primaryHypothesis.causeType)), new Set(["LINT_ERROR", "PIPELINE_AUTHENTICATION_FAILURE", "OOM_KILLED"]));
    assert.ok(multi.causalGraph.edges.filter(edge => edge.relationship === "INDEPENDENT_OF").length >= 3);

    const parentApproval = orchestrator.prepare(multi.incidentId, { requestedBy: "Maker One", approved: true, approvedBy: "Checker One" });
    assert.strictEqual(parentApproval.governance.canExecutePlan, false, "One parent approval must never authorize independent issue groups");
    const parentExecution = await orchestrator.execute(multi.incidentId, {});
    assert.strictEqual(parentExecution.execution.status, "MULTI_ISSUE_APPROVAL_REQUIRED");

    const groupIds = multi.groupAnalyses.map(group => group.issueGroup.issueGroupId);
    const firstPrepared = orchestrator.prepareIssueGroup(multi.incidentId, groupIds[0], { requestedBy: "Maker One", approved: true, approvedBy: "Checker One" });
    const firstGroup = firstPrepared.groupAnalyses.find(group => group.issueGroup.issueGroupId === groupIds[0]);
    assert.strictEqual(firstGroup.governance.canExecutePlan, true);
    assert.strictEqual(firstGroup.approval.issueGroupId, groupIds[0]);
    assert.strictEqual(firstGroup.approval.planHash, firstGroup.remediation.planHash);

    const wrongGroupExecution = await orchestrator.executeIssueGroup(multi.incidentId, groupIds[1], { approvalId: firstGroup.approval.approvalId });
    const wrongGroup = wrongGroupExecution.groupAnalyses.find(group => group.issueGroup.issueGroupId === groupIds[1]);
    assert.strictEqual(wrongGroup.execution.success, false);
    assert.ok(wrongGroup.execution.reasons.some(reason => /plan hash/i.test(reason)), "Approval from another issue group must be rejected");

    for (const issueGroupId of groupIds) {
      const current = orchestrator.get(multi.incidentId);
      const group = current.groupAnalyses.find(item => item.issueGroup.issueGroupId === issueGroupId);
      if (!group.approval || group.approval.issueGroupId !== issueGroupId || group.approval.status !== "APPROVED") {
        orchestrator.prepareIssueGroup(multi.incidentId, issueGroupId, { requestedBy: "Maker One", approved: true, approvedBy: "Checker One" });
      }
      multi = await orchestrator.executeIssueGroup(multi.incidentId, issueGroupId, {});
      const executed = multi.groupAnalyses.find(item => item.issueGroup.issueGroupId === issueGroupId);
      assert.strictEqual(executed.execution.success, true, `Issue group ${issueGroupId} should execute independently in governed mock mode`);
      assert.strictEqual(executed.issueGroup.status, "RESOLVED");
    }
    assert.strictEqual(multi.resolutionStatus, "RESOLVED");
    assert.strictEqual(multi.status, "RESOLVED");
    assert.ok(orchestrator.audit(200).filter(item => item.type === "ENTERPRISE_ISSUE_GROUP_HEALING").length >= 3);

    console.log("Multi-failure analysis test passed: causal-chain grouping, independent GitHub/Harness/Kubernetes decomposition, parent execution block, separate hash-bound approvals, group execution and parent closure verified.");
  } finally {
    restore();
  }
})().catch(error => { restore(); console.error(error); process.exit(1); });
