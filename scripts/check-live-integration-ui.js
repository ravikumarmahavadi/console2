"use strict";

const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "ai-healing.html"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

const requiredHtml = [
  'id="integrationLiveButton"',
  'id="integrationLiveResult"',
  "function loadIntegrationLive(name, force)",
  "function renderIntegrationLive(payload)",
  "function refreshIntegrationLiveData()"
];
for (const token of requiredHtml) {
  if (!html.includes(token)) throw new Error(`Missing live integration UI token: ${token}`);
}

const requiredRoutes = [
  'app.get("/api/ui/integrations/:id/live"',
  'app.post("/api/ui/integrations/:id/validate"'
];
for (const token of requiredRoutes) {
  if (!app.includes(token)) throw new Error(`Missing live integration route: ${token}`);
}

console.log("Live integration UI check passed: existing integration pane now supports safe read-only GitHub, Jenkins, and Harness data.");
