"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const file = path.join(__dirname, "..", "architecture-view.html");
const html = fs.readFileSync(file, "utf8");
const match = html.match(/<script>([\s\S]*?)<\/script>/i);
assert(match, "architecture-view.html must contain an inline script");
new vm.Script(match[1], { filename: "architecture-view.inline.js" });

for (const id of ["projectSelect", "environmentSelect", "clusterSelect", "workloadSelect", "serviceSelect", "podSelect", "flowSelect", "graphHost", "sideContent"]) {
  assert(html.includes(`id="${id}"`), `Missing architecture UI element: ${id}`);
}
for (const flow of ["service", "network", "resource", "rollout"]) {
  assert(html.includes(`value="${flow}"`), `Missing architecture flow option: ${flow}`);
}

console.log("Architecture UI check passed: cascading scope filters, four flow modes, graph canvas, and findings panel are present; inline JavaScript syntax is valid.");
