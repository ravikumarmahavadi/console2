"use strict";
const fs = require("fs");
const path = require("path");
const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const routePattern = /app\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g;
const routes = new Map();
let match;
while ((match = routePattern.exec(source)) !== null) {
  const key = `${match[1].toUpperCase()} ${match[2]}`;
  const line = source.slice(0, match.index).split("\n").length;
  routes.set(key, [...(routes.get(key) || []), line]);
}
const duplicates = [...routes.entries()].filter(([, lines]) => lines.length > 1);
if (duplicates.length) {
  console.error("Duplicate Express route registrations detected:");
  duplicates.forEach(([route, lines]) => console.error(`- ${route}: lines ${lines.join(", ")}`));
  process.exit(1);
}
console.log(`Route inventory check passed: ${routes.size} unique endpoints.`);
