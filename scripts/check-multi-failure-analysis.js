"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const required = [
  "enterprise-intelligence/agents/failureDecompositionAgent.js",
  "enterprise-intelligence/agents/causalGraphAgent.js",
  "enterprise-intelligence/schemas/issueGroup.schema.json",
  "enterprise-intelligence/schemas/causalGraph.schema.json",
  "scripts/test-multi-failure-analysis.js",
  "docs/MULTI_FAILURE_ANALYSIS_V25_3.md",
  "docs/MASTER_PROMPT_GAP_ASSESSMENT_V25_3.md"
];
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing multi-failure component: ${file}`);
}

const orchestrator = fs.readFileSync(path.join(root, "enterprise-intelligence/orchestrators/enterpriseSupervisorOrchestrator.js"), "utf8");
for (const marker of ["Failure Decomposition Agent", "Causal Graph Agent", "MULTI_ISSUE_APPROVAL_REQUIRED", "prepareIssueGroup", "executeIssueGroup"]) {
  if (!orchestrator.includes(marker)) throw new Error(`Missing orchestrator marker: ${marker}`);
}

const routes = fs.readFileSync(path.join(root, "enterprise-intelligence/routes/enterpriseIntelligenceRoutes.js"), "utf8");
for (const marker of ["/incidents/:incidentId/issues", "/incidents/:incidentId/issues/:issueGroupId", "remediation/execute"]) {
  if (!routes.includes(marker)) throw new Error(`Missing issue-group API marker: ${marker}`);
}

const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (!packageJson.scripts?.["test-multi-failure"]) throw new Error("Missing test-multi-failure npm script");

console.log("Multi-failure foundation check passed: decomposition, causal graph, per-group governance, schemas, APIs, tests and documentation are present.");
