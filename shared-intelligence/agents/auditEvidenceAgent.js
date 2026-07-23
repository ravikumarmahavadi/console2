"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { redact } = require("../utils/redaction");

const file = path.join(__dirname, "..", "..", "data", "shared-intelligence-audit.jsonl");

function previousHash() {
  try {
    const lines = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
    return lines.length ? JSON.parse(lines.at(-1)).hash : "GENESIS";
  } catch { return "GENESIS"; }
}

function append(record) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sanitized = redact({ ...record, auditedAt: new Date().toISOString(), previousHash: previousHash() });
  sanitized.hash = crypto.createHash("sha256").update(JSON.stringify(sanitized)).digest("hex");
  fs.appendFileSync(file, `${JSON.stringify(sanitized)}\n`);
  return sanitized;
}

function read(limit = 100) {
  try { return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).slice(-limit).map(line => JSON.parse(line)); }
  catch { return []; }
}

function verify() {
  const records = (() => {
    try { return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)); }
    catch { return []; }
  })();
  const errors = [];
  let expectedPrevious = "GENESIS";
  records.forEach((record, index) => {
    if (record.previousHash !== expectedPrevious) errors.push({ index, hash: record.hash || null, error: "previousHash mismatch" });
    const copy = { ...record };
    delete copy.hash;
    const expectedHash = crypto.createHash("sha256").update(JSON.stringify(copy)).digest("hex");
    if (record.hash !== expectedHash) errors.push({ index, hash: record.hash || null, error: "hash mismatch" });
    expectedPrevious = record.hash;
  });
  return { valid: errors.length === 0, count: records.length, errors };
}

module.exports = { append, read, verify };
