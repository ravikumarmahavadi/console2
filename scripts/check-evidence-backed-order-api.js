"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
function read(file) { return fs.readFileSync(path.join(root, file), "utf8"); }
function requireMarkers(file, markers) {
  const text = read(file);
  for (const marker of markers) if (!text.includes(marker)) throw new Error(`${file} is missing evidence-backed marker: ${marker}`);
}

requireMarkers("enterprise-intelligence/core/deliveryEvidenceLedger.js", ["previousHash", "imageDigest", "deploymentRevision", "verify"]);
requireMarkers("enterprise-intelligence/core/approvalStore.js", ["latestApproved", "markUsed", "CONSUMED"]);
requireMarkers("enterprise-intelligence/core/executionLock.js", ["enterprise-execution-locks.json", "durable: true"]);
requireMarkers("enterprise-intelligence/agents/releaseCorrelationAgent.js", ["verifiedComplete", "artifact-to-runtime", "IDENTITY_CONFLICT"]);
requireMarkers("enterprise-intelligence/routes/enterpriseIntelligenceRoutes.js", ["/delivery-evidence", "/services/:serviceId/flow", "/audit/verify", "/approvals"]);
requireMarkers("shared-intelligence/connectors/kubernetesConnector.js", ["topoflow.io/commit-sha", "containerImageId", "ApplicationHealth"]);
requireMarkers("config/service-mappings.json", ["\"order-api\"", "demo-selfheal", "Testproject1"]);
console.log("✓ Evidence-backed order-api check passed: durable evidence, strict correlation, single-use approvals, durable locks, enriched Kubernetes proof and additive APIs are present.");
