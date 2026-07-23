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

const dataFile = path.join(__dirname, "..", "data", "enterprise-incidents.json");
const auditFile = path.join(__dirname, "..", "data", "shared-intelligence-audit.jsonl");
const notificationFile = path.join(__dirname, "..", "data", "enterprise-notifications.json");
const snapshots = new Map();
for (const file of [dataFile, auditFile, notificationFile]) {
  snapshots.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
}

function restore() {
  for (const [file, contents] of snapshots) {
    if (contents == null) {
      try { fs.unlinkSync(file); } catch {}
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents);
    }
  }
}

(async () => {
  try {
    try { fs.unlinkSync(dataFile); } catch {}
    const orchestrator = new EnterpriseSupervisorOrchestrator();
    const status = await orchestrator.status();
    assert.strictEqual(status.connectors.filter(item => item.key !== "KUBERNETES").length, 17, "Expected 17 non-Kubernetes enterprise tool connectors");
    assert.strictEqual(status.agents.length, 15, "Expected 15 shared enterprise agents including failure decomposition and causal graph");

    const badDeployment = await orchestrator.analyze({
      mockScenario: "bad-deployment",
      source: "MOCK",
      title: "payment-api HTTP 500 increase after deployment",
      message: "Database connection errors started after release",
      service: "payment-api",
      project: "Project 1",
      environment: "PRE",
      namespace: "project1-pre-cluster1",
      requestedBy: "Ravi"
    });
    assert.strictEqual(badDeployment.rootCause.primaryHypothesis.causeType, "BAD_DEPLOYMENT");
    assert.ok(badDeployment.rootCause.confidence >= 0.8, "Bad deployment RCA confidence should be high");
    assert.ok(badDeployment.correlation.sourceCount >= 5, "Expected multi-source evidence");
    assert.strictEqual(badDeployment.remediation.steps[0].connector, "KUBERNETES");
    assert.strictEqual(badDeployment.remediation.steps[0].capability, "ROLLBACK_DEPLOYMENT");
    assert.strictEqual(badDeployment.governance.canExecutePlan, false, "Unapproved remediation must remain blocked");

    const prepared = orchestrator.prepare(badDeployment.incidentId, { requestedBy: "Ravi", approved: true, approvedBy: "Checker One" });
    assert.strictEqual(prepared.governance.canExecutePlan, true, "Approved PRE mock remediation should pass governed simulation policy");
    const executed = await orchestrator.execute(badDeployment.incidentId, { requestedBy: "Ravi", approved: true, approvedBy: "Checker One" });
    assert.strictEqual(executed.execution.success, true, "Mock governed remediation should simulate success");
    assert.strictEqual(executed.execution.status, "HEALED_AND_VALIDATED");

    const cert = await orchestrator.analyze({
      mockScenario: "certificate-expiry",
      source: "MOCK",
      title: "orders-api TLS failure",
      message: "x509 certificate expired",
      service: "orders-api",
      project: "Project 1",
      environment: "PROD",
      namespace: "project1-prod-cluster1"
    });
    assert.strictEqual(cert.rootCause.primaryHypothesis.causeType, "CERTIFICATE_EXPIRED");
    const certPrepared = orchestrator.prepare(cert.incidentId, { requestedBy: "Ravi", approved: true, approvedBy: "Checker One", changeReference: "CHG001900" });
    assert.strictEqual(certPrepared.governance.canExecutePlan, false, "Irreversible certificate renewal must not be auto-executable by default");
    assert.ok(certPrepared.governance.reasons.some(reason => /irreversible/i.test(reason)));

    const secret = await orchestrator.analyze({ mockScenario: "secret-rotation", source: "MOCK", title: "inventory-api 401 errors", message: "credential rejected after rotation", service: "inventory-api", environment: "PRE", namespace: "project2-pre-cluster1" });
    assert.strictEqual(secret.rootCause.primaryHypothesis.causeType, "SECRET_ROTATION_MISMATCH");
    assert.strictEqual(secret.remediation.steps[0].capability, "RESTART_DEPLOYMENT");

    const resource = await orchestrator.analyze({ mockScenario: "resource-saturation", source: "MOCK", title: "search-api CPU saturation", message: "CPU above 95 percent and latency increased", service: "search-api", environment: "PROD", namespace: "project2-prod-cluster2" });
    assert.strictEqual(resource.rootCause.primaryHypothesis.causeType, "RESOURCE_SATURATION");
    assert.strictEqual(resource.remediation.steps[0].capability, "SCALE_DEPLOYMENT");
    assert.ok(resource.impact.businessImpactEvidenceIds.length > 0, "Power BI business-impact evidence should be used");

    const disabledStatus = orchestrator.registry.get("GITHUB_ENTERPRISE").configurationStatus();
    assert.strictEqual(disabledStatus.configured, false, "Unconfigured real connectors must remain safely not ready");
    assert.ok(orchestrator.audit(50).length >= 4, "Enterprise audit records should be written");

    console.log("Enterprise intelligence test passed: 18 total connectors, 15 shared agents, multi-source RCA, approval gating, simulated healing, production irreversible-action blocking, validation and audit verified.");
  } finally {
    restore();
  }
})().catch(error => {
  restore();
  console.error(error);
  process.exit(1);
});
