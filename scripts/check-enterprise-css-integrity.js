"use strict";

const fs = require("fs");
const path = require("path");

const cssPath = path.join(__dirname, "..", "ui", "css", "enterprise-dashboard.css");
const css = fs.readFileSync(cssPath, "utf8");

const failures = [];
if (css.includes("var(--slate-800;font-size")) {
  failures.push("Malformed select-control CSS declaration is present.");
}

const pairs = [["(", ")"], ["{", "}"], ["[", "]"]];
for (const [open, close] of pairs) {
  const openCount = [...css].filter(ch => ch === open).length;
  const closeCount = [...css].filter(ch => ch === close).length;
  if (openCount !== closeCount) failures.push(`Unbalanced ${open}${close}: ${openCount}/${closeCount}`);
}

for (const selector of [".evidence-banner", ".kpi-grid", ".kpi-card", ".sparkline svg", ".dashboard-grid", ".status-footer"]) {
  if (!css.includes(selector)) failures.push(`Required selector missing: ${selector}`);
}

if (failures.length) {
  console.error("Enterprise dashboard CSS integrity check failed:\n- " + failures.join("\n- "));
  process.exit(1);
}

console.log("Enterprise dashboard CSS integrity check passed");
