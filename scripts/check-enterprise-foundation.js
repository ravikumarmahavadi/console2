"use strict";

const fs = require("fs");
const path = require("path");
const { listTools } = require("../enterprise-intelligence/config/toolRegistry");
const { EnterpriseConnectorRegistry } = require("../enterprise-intelligence/connectors/enterpriseConnectorRegistry");

const root = path.join(__dirname, "..", "enterprise-intelligence");
const required = [
  "orchestrators/enterpriseSupervisorOrchestrator.js",
  "routes/enterpriseIntelligenceRoutes.js",
  "agents/eventIdentificationAgent.js",
  "agents/entityResolutionAgent.js",
  "agents/evidencePlanningAgent.js",
  "agents/enterpriseEvidenceCollectionAgent.js",
  "agents/timelineCorrelationAgent.js",
  "agents/releaseCorrelationAgent.js",
  "agents/failureDecompositionAgent.js",
  "agents/causalGraphAgent.js",
  "agents/webhookNormalizerAgent.js",
  "agents/enterpriseRcaAgent.js",
  "agents/contextRetrievalAgent.js",
  "agents/enterpriseImpactRiskAgent.js",
  "agents/remediationRecommendationAgent.js",
  "agents/enterprisePolicyAgent.js",
  "agents/reportingAgent.js",
  "agents/postRemediationValidationAgent.js",
  "connectors/jenkinsEnterpriseConnector.js",
  "connectors/harnessEnterpriseConnector.js",
  "core/incidentLifecycle.js",
  "core/executionLock.js",
  "core/webhookSecurity.js",
  "policies/enterpriseActions.json",
  "policies/environmentPolicies.json",
  "schemas/normalizedAlert.schema.json",
  "schemas/evidence.schema.json",
  "schemas/rcaReport.schema.json",
  "schemas/remediationPlan.schema.json",
  "schemas/issueGroup.schema.json",
  "schemas/causalGraph.schema.json"
];
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) {
    console.error(`Missing enterprise foundation file: ${file}`);
    process.exit(1);
  }
}

const routeSource = fs.readFileSync(path.join(root, "routes/enterpriseIntelligenceRoutes.js"), "utf8");
const routePattern = /router\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g;
const routes = new Set();
let routeMatch;
while ((routeMatch = routePattern.exec(routeSource)) !== null) {
  const key = `${routeMatch[1].toUpperCase()} ${routeMatch[2]}`;
  if (routes.has(key)) throw new Error(`Duplicate enterprise route ${key}`);
  routes.add(key);
}
if (routes.size < 13) throw new Error(`Expected at least 13 enterprise API routes, found ${routes.size}`);

const tools = listTools();
if (tools.length !== 17) throw new Error(`Expected 17 enterprise tools, found ${tools.length}`);
const registry = new EnterpriseConnectorRegistry();
if (registry.status().length !== 18) throw new Error("Expected 17 enterprise tools plus Kubernetes bridge");
for (const tool of tools) {
  if (!tool.readOperations.length) throw new Error(`${tool.name} has no read operation template`);
  if (!tool.evidenceRoles.length) throw new Error(`${tool.name} has no evidence role`);
}
console.log(`Enterprise foundation check passed: 17 tool capability packs, Kubernetes bridge, 15 shared agents, release correlation, lifecycle controls, schemas, policies, mocks and ${routes.size} governed routes are present.`);
