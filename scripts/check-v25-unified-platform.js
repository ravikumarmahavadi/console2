"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
function read(file) { return fs.readFileSync(path.join(root, file), "utf8"); }
function requireMarkers(file, markers) {
  const text = read(file);
  for (const marker of markers) {
    if (!text.includes(marker)) throw new Error(`${file} is missing required V25 marker: ${marker}`);
  }
}

requireMarkers("enterprise-intelligence/config/toolRegistry.js", ["JENKINS", "HARNESS", "RETRY_GITHUB_WORKFLOW"]);
requireMarkers("enterprise-intelligence/orchestrators/enterpriseSupervisorOrchestrator.js", ["releaseCorrelationAgent", "executionLock", "notificationDispatcher", "ROLLED_BACK"]);
requireMarkers("enterprise-intelligence/services/kubernetesIncidentWatcher.js", ["SYSTEM:KUBERNETES_WATCHER", "ACTIVE_INCIDENT_EXISTS", "UNIFIED_K8S_WATCH_ENABLED"]);
requireMarkers("enterprise-intelligence/routes/enterpriseIntelligenceRoutes.js", ["/webhooks/:source", "/incidents/:incidentId/approve", "/incidents/:incidentId/remediation/execute", "/notifications"]);
requireMarkers("services/devOpsCommandCenterService.js", ["primaryFailingTool", "releaseCorrelation", "Unified enterprise incidents"]);
requireMarkers("technical-console-v24.html", ["Primary Failing Tool", "Execute Approved Plan", "/api/enterprise/incidents/"]);
requireMarkers("live-tool-flow-v24.html", ["primaryFailingTool", "selectedIncident.releaseCorrelation", "toolStates"]);
requireMarkers(".env.example", ["UNIFIED_DEVOPS_ORCHESTRATOR_ENABLED=true", "JENKINS_EXECUTION_ENABLED=false", "HARNESS_EXECUTION_ENABLED=false", "UNIFIED_K8S_WATCH_ENABLED=false"]);
requireMarkers(".gitignore", [".env", "data/"]);

for (const file of [
  "enterprise-intelligence/schemas/unifiedIncident.schema.json",
  "enterprise-intelligence/schemas/releaseCorrelation.schema.json",
  "enterprise-intelligence/schemas/approvalEnvelope.schema.json"
]) JSON.parse(read(file));

const mapping = JSON.parse(read("config/service-mappings.json"));
const providers = new Set(Object.values(mapping.services || {}).map(item => item.pipelineProvider));
if (!providers.has("JENKINS") || !providers.has("HARNESS")) throw new Error("Service mappings must include both Jenkins and Harness delivery paths");

console.log("✓ V25 unified platform check passed: connectors, lifecycle, correlation, governance, watcher, UI, schemas and safe defaults are present.");
