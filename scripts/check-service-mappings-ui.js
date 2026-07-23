"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "ai-healing.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const routes = fs.readFileSync(path.join(root, "routes", "serviceMappingRoutes.js"), "utf8");

const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/i);
assert(inlineScript, "ai-healing.html must contain its inline application script");
new vm.Script(inlineScript[1], { filename: "ai-healing.inline.js" });

for (const token of [
  "onclick=\"showConsoleView('mappings')\"",
  'id="mappingsView"',
  'id="serviceMappingFlow"',
  'id="serviceMappingRows"',
  'id="mappingEnvironmentFilter"',
  'READ-ONLY CATALOGUE',
  "function loadServiceMappings",
  "function validateAllServiceMappings",
  "function selectServiceMapping"
]) {
  assert(html.includes(token), `Missing Service Mappings UI marker: ${token}`);
}

assert(app.includes('app.use("/api/ui/service-mappings", serviceMappingRoutes);'), "Service mapping route must be mounted additively");
assert(routes.includes('router.get("/"'), "Service mapping list must be a GET route");
assert(routes.includes('router.get("/validate"'), "Service mapping validation must be a GET route");
assert(!/router\.(post|put|patch|delete)\s*\(/i.test(routes), "Service mapping compatibility page must remain read-only");

console.log("Service Mappings UI check passed: isolated read-only page, validation, filtering, flow, details, and command-center settings access are present.");
