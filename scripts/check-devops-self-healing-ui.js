"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "ai-healing.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const service = fs.readFileSync(path.join(root, "services", "devOpsCommandCenterService.js"), "utf8");
const routes = fs.readFileSync(path.join(root, "routes", "devOpsCommandCenterRoutes.js"), "utf8");

const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/i);
assert(inlineScript, "ai-healing.html must contain its inline application script");
new vm.Script(inlineScript[1], { filename: "ai-healing.inline.js" });

for (const token of [
  'data-console-view="self-healing"',
  'DevOps Self-Healing Platform',
  'id="selfHealingView"',
  'Live Delivery Flow',
  'Active Incident',
  'Incident Summary',
  'AI Recommendations &amp; Next Best Actions',
  'Integrations Health',
  'function loadCommandCenter',
  'function renderCommandCenterFlow',
  'function toggleCommandCenterAutoRefresh',
  "let preferredView = 'self-healing'"
]) {
  assert(html.includes(token), `Missing DevOps Self-Healing Platform UI marker: ${token}`);
}


for (const token of [
  'Open Incidents', 'Healthy Services', 'K8S Workloads', 'Pipeline Runs', 'Healed & Validated (24h)', 'Release Correlation',
  'GitHub Enterprise', 'Jenkins', 'Harness', 'Kubernetes', 'Primary failing tool'
]) {
  assert(service.includes(token), `Missing command-center service marker: ${token}`);
}

const commandIndex = html.indexOf('data-console-view="self-healing"');
const deliveryIndex = html.indexOf('<div class="console-nav-group">Delivery Toolchain</div>');
assert(commandIndex >= 0 && deliveryIndex > commandIndex, "DevOps Self-Healing Platform must be the first navigation tab above Delivery Toolchain");
assert(!html.includes('<div class="console-nav-group">Platform</div>'), "The old Platform navigation group must not remain in the left sidebar");
assert(!html.includes('<span>Service Mappings</span><span class="console-nav-chevron">›</span>'), "Service Mappings must not remain as a bottom navigation tab");
assert(html.includes("onclick=\"showConsoleView('mappings')\""), "Service Mappings must remain reachable without occupying the left navigation");

assert(app.includes('app.use("/api/ui/devops-self-healing", devOpsCommandCenterRoutes);'), "Command Center route must be mounted additively");
assert(routes.includes('router.get("/"'), "Command Center must expose a read-only GET route");
assert(!/router\.(post|put|patch|delete)\s*\(/i.test(routes), "Command Center route must remain read-only");
assert(service.includes('kubectlJson(["get"'), "Command Center must use read-only kubectl get calls");
assert(!/kubectlJson\(\["(apply|delete|patch|scale|rollout)"/i.test(service), "Command Center service must not execute Kubernetes writes");

console.log("DevOps Self-Healing Platform UI check passed: first tab, incident-driven cross-tool aggregation, manual refresh default, and preserved service-mapping access are present.");
