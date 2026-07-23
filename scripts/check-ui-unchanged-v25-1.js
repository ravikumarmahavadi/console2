"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const original = JSON.parse(fs.readFileSync(path.join(root, "docs", "UI_BASELINE_HASHES_V25_1.json"), "utf8"));
const approved = JSON.parse(fs.readFileSync(path.join(root, "docs", "UI_APPROVED_REFINEMENTS_HASHES_V25_3_2.json"), "utf8"));
const approvedFiles = new Set(Object.keys(approved.files || {}));

for (const [file, originalHash] of Object.entries(original.files || {})) {
  const expected = approvedFiles.has(file) ? approved.files[file] : originalHash;
  const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex");
  if (actual !== expected) {
    throw new Error(`Protected UI file changed outside the approved V25.3.2 UI-only refinements: ${file}`);
  }
}

const designCss = fs.readFileSync(path.join(root, "ui", "css", "design-system.css"), "utf8");
const dashboardCss = fs.readFileSync(path.join(root, "ui", "css", "enterprise-dashboard.css"), "utf8");
const liveFlow = fs.readFileSync(path.join(root, "live-tool-flow.html"), "utf8");
const liveFlowV24 = fs.readFileSync(path.join(root, "live-tool-flow-v24.html"), "utf8");
const family = '"Segoe UI Variable Text","Segoe UI",Roboto,Arial,sans-serif';

if (!designCss.includes(`font-family:${family};`)) throw new Error("Global Segoe UI typography is missing.");
if (!dashboardCss.includes("font-size:16px") || !dashboardCss.includes("font-weight:400")) {
  throw new Error("Docker Desktop-style navigation typography is missing.");
}
if (!liveFlow.includes(`font-family:${family}`) || !liveFlowV24.includes(`font-family:${family}`)) {
  throw new Error("Live Tool Flow Segoe UI typography is missing.");
}

console.log(
  `✓ UI protection check passed: ${Object.keys(original.files || {}).length - approvedFiles.size} protected HTML files unchanged; ` +
  `${approvedFiles.size} approved UI-only HTML changes verified.`
);
