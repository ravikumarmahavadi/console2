"use strict";

const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const shell = fs.readFileSync(path.join(root, "ai-healing.html"), "utf8");
const flow = fs.readFileSync(path.join(root, "live-tool-flow.html"), "utf8");

const shellTokens = [
  'View Live Flow', 'id="liveToolFlowModal"', 'id="liveToolFlowFrame"',
  'function openLiveToolFlow()', 'function closeLiveToolFlow()', 'function refreshLiveToolFlow()'
];
for (const token of shellTokens) if (!shell.includes(token)) throw new Error(`Missing Live Tool Flow shell token: ${token}`);

const flowTokens = [
  'Live Tool Flow Visualizer', 'const nodes = [', 'const edges = [',
  'function refreshFlow(manual)', 'function fitToScreen()', 'function zoomBy(delta,origin)',
  'class="edge ${kind}"', '/api/ui/integrations', '/api/enterprise/status', '/api/namespaces',
  'Evidence-Driven Governed Self-Healing Flow'
];
for (const token of flowTokens) if (!flow.includes(token)) throw new Error(`Missing Live Tool Flow page token: ${token}`);

const requiredNodes = ['Dynatrace','Splunk','GitHub Enterprise','Jenkins','Harness','RCA Agent','Risk & Policy Agent','Kubernetes','JIRA','ServiceNow','Confluence'];
for (const node of requiredNodes) if (!flow.includes(`name:'${node}'`)) throw new Error(`Missing visualizer node: ${node}`);

const removedFromNav = ['cyberark','dynatrace','grafana','hashicorp-vault','ibm-api-connect','nexus-iq','power-bi','sonarqube','splunk','ucd','venafi'];
for (const id of removedFromNav) if (shell.includes(`data-console-view="${id}"`)) throw new Error(`Hidden backend tool is still visible in navigation: ${id}`);

console.log("Live Tool Flow UI check passed: modal launch, animated topology, live API status, pan/zoom, node inspection, and reduced Other Tools navigation are present.");
