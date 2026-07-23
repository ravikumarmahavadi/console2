"use strict";

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "ai-healing.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

const visibleTools = [
  ["github-enterprise", "GitHub Enterprise"],
  ["confluence", "Confluence"],
  ["jira", "JIRA"],
  ["servicenow", "ServiceNow"]
];
const backendTools = [
  ["github-enterprise", "GitHub Enterprise"], ["confluence", "Confluence"], ["cyberark", "CyberArk"],
  ["dynatrace", "Dynatrace"], ["grafana", "Grafana"], ["hashicorp-vault", "HashiCorp Vault"],
  ["ibm-api-connect", "IBM API Connect"], ["jira", "JIRA"], ["nexus-iq", "Nexus IQ"],
  ["power-bi", "Power BI"], ["servicenow", "ServiceNow"], ["sonarqube", "SonarQube"],
  ["splunk", "Splunk"], ["ucd", "UCD"], ["venafi", "Venafi"]
];
const hiddenUiTools = backendTools.filter(([id]) => !visibleTools.some(([visibleId]) => visibleId === id));

const architectureIndex = html.indexOf('data-console-view="architecture"');
if (architectureIndex < 0) throw new Error("K8S Architecture navigation button is missing");

for (const [id, label] of visibleTools) {
  const navToken = `data-console-view="${id}"`;
  const navIndex = html.indexOf(navToken);
  if (navIndex < 0) throw new Error(`Missing visible navigation button: ${label}`);
  if (navIndex <= architectureIndex) throw new Error(`${label} must appear after K8S Architecture`);
}
for (const [id, label] of hiddenUiTools) {
  if (html.includes(`data-console-view="${id}"`)) throw new Error(`${label} should remain available in backend metadata but hidden from the left navigation`);
}
for (const [id, label] of backendTools) {
  if (!html.includes(`title: '${label}'`)) throw new Error(`Missing console metadata: ${label}`);
  if (!app.includes(`id: "${id}"`)) throw new Error(`Missing backend readiness metadata: ${label}`);
}
if (!html.includes('<div class="console-nav-group">Other Tools</div>')) throw new Error("Other Tools navigation group is missing");
if (!html.includes('<div class="console-nav-group">Live Flow</div>')) throw new Error("Live Flow navigation group is missing");
if (!html.includes('View Live Flow')) throw new Error("View Live Flow button is missing");
if (!html.includes("const integrationViews = new Set([")) throw new Error("Integration view registry is missing");

console.log(`Enterprise tool navigation check passed: ${visibleTools.length} tools remain visible, all ${backendTools.length} backend tools remain registered, and Live Flow is present.`);
