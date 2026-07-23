"use strict";

const assert = require("assert");
const { readServiceMappings, normalizeMapping } = require("../services/serviceMappingReadService");

const payload = readServiceMappings();
assert.strictEqual(payload.success, true);
assert.strictEqual(payload.readOnly, true);
assert(payload.summary.total >= 1, "Expected at least one configured service mapping");
assert(Array.isArray(payload.mappings));
assert(payload.mappings.some(mapping => mapping.id === "payment-api"), "Existing payment-api mapping must be preserved");

for (const mapping of payload.mappings) {
  assert(Array.isArray(mapping.stages));
  assert.strictEqual(mapping.stages.length, 9);
  assert(["HEALTHY", "WARNING", "ERROR"].includes(mapping.status));
  assert(!JSON.stringify(mapping).match(/token|password|secret/i), "Normalized mapping output must not expose credential fields");
}

const incomplete = normalizeMapping("sample-api", { kubernetes: { namespace: "dev" } });
assert.strictEqual(incomplete.status, "ERROR");
assert(incomplete.issues.some(issue => issue.includes("required")));

console.log(`Service mapping tests passed: ${payload.summary.total} mapping(s) normalized without changing the source file.`);
