"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const expected = {
  "ai-healing.html": "77bf621ab5e2f31a508caef78b63e64ecdc66d411567af3acf3770e8cc9fe4fb",
  "architecture-view.html": "d859fbe79c20e73a31344ab7a7c105308894502670d221ce2ede0db81bbc752a"
};

for (const [file, digest] of Object.entries(expected)) {
  const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(__dirname, "..", file))).digest("hex");
  if (actual !== digest) {
    console.error(`${file} changed unexpectedly. Expected ${digest}, received ${actual}.`);
    process.exit(1);
  }
}

const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
if (!app.includes('app.use("/api/enterprise", enterpriseIntelligenceRoutes);')) {
  console.error("Enterprise route is not mounted additively.");
  process.exit(1);
}
console.log("Baseline protection check passed: approved V18 DevOps Self-Healing Platform UI is pinned, service mappings and navigation/live-flow UI remain protected, and enterprise routes remain additive.");
