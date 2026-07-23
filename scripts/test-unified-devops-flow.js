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
const webhookNormalizer = require("../enterprise-intelligence/agents/webhookNormalizerAgent");

const dataFile = path.join(__dirname, "..", "data", "enterprise-incidents.json");
const auditFile = path.join(__dirname, "..", "data", "shared-intelligence-audit.jsonl");
const notificationFile = path.join(__dirname, "..", "data", "enterprise-notifications.json");
const snapshots = new Map([dataFile, auditFile, notificationFile].map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
function restore() {
  for (const [file, contents] of snapshots) {
    if (contents == null) { try { fs.unlinkSync(file); } catch {} }
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents); }
  }
}

async function analyze(orchestrator, mockScenario, service, namespace, pipelineProvider) {
  return orchestrator.analyze({
    mockScenario, source: "MOCK", title: mockScenario, message: `${mockScenario} acceptance test`, service,
    environment: "PRE", namespace, pipelineProvider, requestedBy: "Maker One"
  });
}

(async () => {
  try {
    try { fs.unlinkSync(dataFile); } catch {}
    const orchestrator = new EnterpriseSupervisorOrchestrator();

    const github = await analyze(orchestrator, "github-workflow-failure", "payment-api", "project1-pre-cluster1", "JENKINS");
    assert.strictEqual(github.releaseCorrelation.primaryFailingTool, "GITHUB_ENTERPRISE");
    assert.strictEqual(github.rootCause.primaryHypothesis.causeType, "GITHUB_WORKFLOW_FAILURE");
    assert.strictEqual(github.remediation.steps[0].capability, "RETRY_GITHUB_WORKFLOW");
    assert.ok(github.remediation.planHash && github.evidenceHash, "Approval must bind plan and evidence hashes");

    const jenkins = await analyze(orchestrator, "jenkins-pipeline-failure", "payment-api", "project1-pre-cluster1", "JENKINS");
    assert.strictEqual(jenkins.releaseCorrelation.primaryFailingTool, "JENKINS");
    assert.strictEqual(jenkins.rootCause.rootCauseTool, "JENKINS");
    assert.strictEqual(jenkins.remediation.steps[0].connector, "JENKINS");
    assert.strictEqual(jenkins.remediation.steps[0].capability, "RETRY_JENKINS_BUILD");
    assert.strictEqual(jenkins.releaseCorrelation.complete, true, "Jenkins release trace should link commit, build, image and Kubernetes target");
    assert.ok(jenkins.releaseCorrelation.chain.some(item => item.stage === "CI" && /145/.test(String(item.identity))), "Build 145 must be visible in the trace");

    const selfApproved = orchestrator.prepare(jenkins.incidentId, { requestedBy: "Same User", approved: true, approvedBy: "Same User" });
    assert.strictEqual(selfApproved.governance.canExecutePlan, false, "Maker must not approve the same PRE remediation");
    assert.ok(selfApproved.governance.reasons.some(reason => /maker-checker/i.test(reason)));

    const approvedJenkins = orchestrator.prepare(jenkins.incidentId, { requestedBy: "Maker One", approved: true, approvedBy: "Checker One" });
    assert.strictEqual(approvedJenkins.governance.canExecutePlan, true, "Distinct maker/checker should approve a bounded Jenkins retry in mock mode");
    assert.strictEqual(approvedJenkins.approval.planHash, jenkins.remediation.planHash);
    assert.strictEqual(approvedJenkins.approval.evidenceHash, jenkins.evidenceHash);
    const healedJenkins = await orchestrator.execute(jenkins.incidentId, { requestedBy: "Maker One", approved: true, approvedBy: "Checker One" });
    assert.strictEqual(healedJenkins.status, "RESOLVED");
    assert.strictEqual(healedJenkins.execution.status, "HEALED_AND_VALIDATED");

    const harness = await analyze(orchestrator, "harness-pipeline-failure", "orders-api", "project2-pre-cluster1", "HARNESS");
    assert.strictEqual(harness.context.pipelineProvider, "HARNESS");
    assert.strictEqual(harness.releaseCorrelation.primaryFailingTool, "HARNESS");
    assert.strictEqual(harness.rootCause.primaryHypothesis.causeType, "HARNESS_PIPELINE_FAILURE");
    assert.strictEqual(harness.remediation.steps[0].connector, "HARNESS");
    assert.strictEqual(harness.remediation.steps[0].capability, "RETRY_HARNESS_EXECUTION");
    assert.strictEqual(harness.releaseCorrelation.complete, true, "Harness trace should link commit, build/execution, image and Kubernetes target");

    const unknown = await orchestrator.analyze({ mockScenario: "jenkins-pipeline-failure", source: "MOCK", title: "unknown environment", service: "unmapped-api", namespace: "mystery-namespace" });
    assert.strictEqual(unknown.context.environment, "UNKNOWN");
    assert.strictEqual(unknown.status, "BLOCKED_BY_POLICY");
    assert.strictEqual(unknown.governance.environmentOk, false);

    const normalizedJenkins = webhookNormalizer.normalize("jenkins", { name: "payment-api-build", build: { number: 145, status: "FAILURE", url: "http://jenkins/job/payment-api-build/145" } }, {});
    assert.strictEqual(normalizedJenkins.source, "JENKINS");
    assert.strictEqual(normalizedJenkins.jenkinsJob, "payment-api-build");
    const normalizedHarness = webhookNormalizer.normalize("harness", { pipelineIdentifier: "orders-api-deploy", planExecutionId: "exec-8342", status: "FAILED" }, {});
    assert.strictEqual(normalizedHarness.source, "HARNESS");
    assert.strictEqual(normalizedHarness.harnessPipeline, "orders-api-deploy");

    const trace = orchestrator.get(harness.incidentId).releaseCorrelation;
    assert.ok(trace.chain.some(item => item.tool === "GITHUB_ENTERPRISE"));
    assert.ok(trace.chain.some(item => item.tool === "HARNESS"));
    assert.ok(trace.chain.some(item => item.tool === "KUBERNETES"));
    assert.ok(orchestrator.audit(100).some(item => item.type === "ENTERPRISE_HEALING"), "End-to-end governed execution must be audited");

    console.log("Unified DevOps flow test passed: GitHub, Jenkins, Harness and Kubernetes correlation; primary tool detection; maker-checker; hash-bound approval; governed retry; validation; fail-closed UNKNOWN environment; webhook normalization; audit.");
  } finally { restore(); }
})().catch(error => { restore(); console.error(error); process.exit(1); });
