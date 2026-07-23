"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "enterprise-console.html"), "utf8");
const js = fs.readFileSync(path.join(root, "ui", "js", "enterprise-dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(root, "ui", "css", "enterprise-dashboard.css"), "utf8");
const service = fs.readFileSync(path.join(root, "services", "enterpriseDashboardService.js"), "utf8");
const routes = fs.readFileSync(path.join(root, "routes", "enterpriseDashboardRoutes.js"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const vm = require("vm");
const technicalHtml = fs.readFileSync(path.join(root, "technical-console-v24.html"), "utf8");
const technicalInline = technicalHtml.match(/<script>([\s\S]*?)<\/script>/i);
assert(technicalInline, "technical-console-v24.html must contain its application script");
new vm.Script(technicalInline[1], { filename: "technical-console-v24.inline.js" });

for (const token of [
  "Leadership View", "Management View", "Platform Health", "Delivery Overview", "Incidents", "Releases",
  "Services & Environments", "Risks & Compliance", "Policies & Governance", "Approvals", "Reports",
  "DevOps Self-Healing", "K8S Explorer", "K8S Ask AI", "K8S Architecture", "Live Tool Flow"
]) assert(html.includes(token), `Missing enterprise navigation/view marker: ${token}`);

for (const token of [
  "Validated evidence only", "Mapping Required", "Insufficient History", "Stage 2", "buildEnterpriseDashboard",
  "architecture-findings.json", "governanceGaps", "readiness", "executiveActions"
]) assert(service.includes(token) || html.includes(token) || js.includes(token), `Missing evidence-policy marker: ${token}`);

assert(app.includes('app.use("/api/ui/enterprise-dashboard", enterpriseDashboardRoutes);'), "Enterprise dashboard route must be mounted");
assert(routes.includes('router.get("/"'), "Enterprise dashboard must expose a read-only GET route");
assert(!/router\.(post|put|patch|delete)\s*\(/i.test(routes), "Enterprise dashboard route must remain read-only");
assert(js.includes('/technical-console-v24.html?embedded=1&view='), "Existing technical UI must remain embedded and reachable");
assert(js.includes('/live-tool-flow-v24.html?embedded=1'), "Live Tool Flow must remain reachable");
assert(css.includes(".kpi-grid") && css.includes(".technical-panel"), "Enterprise dashboard visual system is incomplete");
assert(!html.includes("91.2%") && !html.includes("78%") && !html.includes("732"), "Reference-image sample metrics must not be hard-coded");

console.log("Enterprise dashboard UI check passed: persona views, evidence-only metrics, Stage 2 readiness, technical drill-down, and read-only aggregation are present.");
