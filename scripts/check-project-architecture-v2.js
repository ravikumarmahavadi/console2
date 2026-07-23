"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const requiredFiles = [
  "shared-intelligence/schemas/projectArchitectureEvidenceSchema.js",
  "shared-intelligence/schemas/project-architecture-evidence.schema.json",
  "shared-intelligence/architecture-v2/projectMappingService.js",
  "shared-intelligence/architecture-v2/documentedArchitectureCollector.js",
  "shared-intelligence/architecture-v2/githubDeclaredArchitectureCollector.js",
  "shared-intelligence/architecture-v2/pipelineArchitectureCollector.js",
  "shared-intelligence/architecture-v2/kubernetesProjectArchitectureCollector.js",
  "shared-intelligence/architecture-v2/runtimeDependencyCollector.js",
  "shared-intelligence/architecture-v2/architectureGraphBuilder.js",
  "shared-intelligence/architecture-v2/crossToolArchitectureRules.js",
  "shared-intelligence/architecture-v2/architectureCoverageConfidenceAgent.js",
  "shared-intelligence/architecture-v2/projectRiskAnalysisAgent.js",
  "shared-intelligence/architecture-v2/recommendationRoutingAgent.js",
  "shared-intelligence/architecture-v2/architectureSnapshotStore.js",
  "shared-intelligence/architecture-v2/postChangeArchitectureValidationAgent.js",
  "shared-intelligence/architecture-v2/projectArchitectureOrchestrator.js",
  "shared-intelligence/routes/projectArchitectureV2Routes.js",
  "project-architecture-v2.html"
];
for (const file of requiredFiles) assert(fs.existsSync(path.join(root, file)), `Missing ${file}`);

const mappings = JSON.parse(fs.readFileSync(path.join(root, "config", "service-mappings.json"), "utf8"));
assert.strictEqual(mappings.schemaVersion, "2.0", "service-mappings.json must be project-scoped schema 2.0");
assert(mappings.projects && Object.keys(mappings.projects).length >= 1, "Project mappings are required");
assert(mappings.services && Object.keys(mappings.services).length >= 1, "Legacy services mapping must remain for backward compatibility");
for (const [projectId, project] of Object.entries(mappings.projects)) {
  assert(project.services && Object.keys(project.services).length, `Project ${projectId} has no services`);
  for (const [serviceId, service] of Object.entries(project.services)) assert.strictEqual(service.projectId, projectId, `Service ${serviceId} projectId mismatch`);
}

const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
assert(app.includes('app.use("/api/v2/architecture", projectArchitectureV2Routes);'), "V2 architecture API is not mounted");
assert(app.includes('app.use("/api/architecture", architectureRoutes);'), "Existing V1 architecture route must remain mounted");

const envExample = fs.readFileSync(path.join(root, ".env.example"), "utf8");
for (const marker of ["PROJECT_ARCHITECTURE_V2_ENABLED", "OTEL_SERVICE_GRAPH_URL", "PRODUCTION_EXECUTION_ENABLED=false"]) assert(envExample.includes(marker), `Missing environment marker ${marker}`);

const page = fs.readFileSync(path.join(root, "project-architecture-v2.html"), "utf8");
for (const marker of ["Service Flow", "Network Flow", "Data Flow", "Delivery Flow", "/api/v2/architecture/projects/"]) assert(page.includes(marker), `V2 page missing ${marker}`);
const inline = page.match(/<script>([\s\S]*?)<\/script>/i);
assert(inline, "V2 page inline script is missing");
new vm.Script(inline[1], { filename: "project-architecture-v2.inline.js" });

console.log(`Project Architecture V2 foundation check passed: ${Object.keys(mappings.projects).length} project mappings, legacy services preserved, ${requiredFiles.length} additive production architecture files verified.`);
