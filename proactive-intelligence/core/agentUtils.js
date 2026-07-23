"use strict";

function boolEnv(name, fallback = false) {
  const value = process.env[name];
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, number(value)));
}

function list(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (value == null || value === "") return [];
  return String(value).split(",").map((item) => item.trim()).filter(Boolean);
}

function riskLevel(score) {
  const value = clamp(score);
  if (value >= 80) return "CRITICAL";
  if (value >= 60) return "HIGH";
  if (value >= 35) return "MEDIUM";
  return "LOW";
}

function result(agent, input, output = {}) {
  return {
    agent,
    generatedAt: new Date().toISOString(),
    mode: "ADVISORY",
    inputSummary: {
      service: input?.service || null,
      environment: input?.environment || null,
      incidentId: input?.incidentId || null,
      commitSha: input?.commitSha || null
    },
    ...output
  };
}

module.exports = { boolEnv, number, clamp, list, riskLevel, result };
