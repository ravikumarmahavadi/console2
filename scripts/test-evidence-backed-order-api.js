"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createEvidence } = require("../enterprise-intelligence/core/evidence");
const deliveryLedger = require("../enterprise-intelligence/core/deliveryEvidenceLedger");
const releaseCorrelation = require("../enterprise-intelligence/agents/releaseCorrelationAgent");
const { JsonStore } = require("../enterprise-intelligence/core/jsonStore");
const { ApprovalStore } = require("../enterprise-intelligence/core/approvalStore");
const { EnterpriseSupervisorOrchestrator } = require("../enterprise-intelligence/orchestrators/enterpriseSupervisorOrchestrator");
const audit = require("../shared-intelligence/agents/auditEvidenceAgent");

process.env.ENTERPRISE_INTELLIGENCE_ENABLED = "true";
process.env.ENTERPRISE_OBSERVER_ENABLED = "true";
process.env.ENTERPRISE_REMEDIATION_ENABLED = "true";
process.env.ENTERPRISE_ALLOW_MOCK_EXECUTION = "true";
process.env.ENTERPRISE_REQUIRE_APPROVAL = "true";
process.env.ENTERPRISE_MIN_INDEPENDENT_SOURCES = "2";
process.env.ENTERPRISE_MIN_RCA_CONFIDENCE = "0.80";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "k8sconsole-evidence-test-"));
const ledgerFile = path.join(tmp, "delivery-evidence.jsonl");
const incidentFile = path.join(tmp, "incidents.json");
const approvalFile = path.join(tmp, "approvals.json");

(async () => {
  const record = deliveryLedger.append({
    serviceId: "order-api", repository: "demo/Testproject1", commitSha: "abc123def456",
    pipelineProvider: "JENKINS", pipelineName: "Testproject1", pipelineRunId: "101", status: "SUCCEEDED",
    image: "demo/order-api", imageDigest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    namespace: "demo-selfheal", deployment: "order-api", deploymentRevision: "9", healthStatus: "HEALTHY"
  }, ledgerFile);
  assert.ok(record.hash && record.previousHash === "GENESIS");
  assert.strictEqual(deliveryLedger.verify(ledgerFile).valid, true);

  const common = { service: "order-api", environment: "TEST", namespace: "demo-selfheal" };
  const evidence = [
    createEvidence({ ...common, source: "GITHUB_ENTERPRISE", details: { commitSha: "abc123def456" }, fact: "Commit observed" }),
    createEvidence({ ...common, source: "JENKINS", details: { commitSha: "abc123def456", buildNumber: 101, imageDigest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", deploymentRevision: "9" }, fact: "Build and deployment proof observed" }),
    createEvidence({ ...common, source: "KUBERNETES", details: { imageDigest: "docker-pullable://demo/order-api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", deploymentRevision: "9" }, fact: "Running pod proof observed" })
  ];
  const verified = releaseCorrelation.correlate({ incidentId: "INC-TEST" }, { ...common, pipelineProvider: "JENKINS", githubRepository: "demo/Testproject1", jenkinsJob: "Testproject1", resourceMap: { kubernetes: { deployment: "order-api" } } }, evidence);
  assert.strictEqual(verified.verifiedComplete, true);
  assert.strictEqual(verified.verificationStatus, "VERIFIED_END_TO_END");
  assert.ok(verified.edges.every(item => ["VERIFIED", "CORRELATED"].includes(item.status)));

  const mismatchEvidence = evidence.map(item => item.source === "KUBERNETES" ? createEvidence({ ...common, source: "KUBERNETES", details: { imageDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", deploymentRevision: "9" }, fact: "Different running image" }) : item);
  const mismatch = releaseCorrelation.correlate({ incidentId: "INC-MISMATCH" }, { ...common, pipelineProvider: "JENKINS", githubRepository: "demo/Testproject1", jenkinsJob: "Testproject1", resourceMap: { kubernetes: { deployment: "order-api" } } }, mismatchEvidence);
  assert.strictEqual(mismatch.verifiedComplete, false);
  assert.strictEqual(mismatch.verificationStatus, "IDENTITY_CONFLICT");

  const orchestrator = new EnterpriseSupervisorOrchestrator({
    store: new JsonStore(incidentFile, "incidentId"),
    approvals: new ApprovalStore(approvalFile)
  });
  const incident = await orchestrator.analyze({ mockScenario: "jenkins-pipeline-failure", source: "MOCK", title: "Jenkins failure", service: "payment-api", namespace: "project1-pre-cluster1", pipelineProvider: "JENKINS", requestedBy: "Maker One" });
  const approved = orchestrator.prepare(incident.incidentId, { requestedBy: "Maker One", approved: true, approvedBy: "Checker One" });
  assert.ok(approved.approval.approvalId.startsWith("APR-"));
  assert.strictEqual(approved.approval.used, false);
  const executed = await orchestrator.execute(incident.incidentId, { approved: true, requestedBy: "Maker One", approvedBy: "Checker One" });
  assert.strictEqual(executed.status, "RESOLVED");
  assert.strictEqual(executed.approval.used, true);
  const duplicate = await orchestrator.execute(incident.incidentId, { approved: true, requestedBy: "Maker One", approvedBy: "Checker One" });
  assert.strictEqual(duplicate.execution.success, false);
  assert.ok(duplicate.execution.reasons.some(reason => /consumed|already been used/i.test(reason)));
  assert.strictEqual(audit.verify().valid, true);

  console.log("Evidence-backed order-api tests passed: hash-chained delivery proof, strict commit/digest/revision matching, mismatch detection, persisted approval, single-use execution and audit verification.");
})().catch(error => { console.error(error); process.exit(1); }).finally(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
