"use strict";

const { evolve } = require("../core/immutableContext");

function bounded(value, min, max) { return Math.max(min, Math.min(max, value)); }

function calculate(context) {
  const resolved = context.resolved || {};
  const evidence = context.evidence || [];
  const namespaces = new Set(evidence.map(item => item.namespace).filter(Boolean));
  if (resolved.namespace) namespaces.add(resolved.namespace);
  const dependencies = new Set();
  for (const item of evidence) {
    for (const value of item.evidence?.dependencies || item.dependencies || []) dependencies.add(String(value));
  }
  const traffic = evidence.map(item => Number(item.evidence?.requestsPerSecond || item.evidence?.trafficVolume || 0)).filter(Number.isFinite).reduce((a,b)=>a+b,0);
  const userImpact = evidence.map(item => Number(item.evidence?.affectedUsers || 0)).filter(Number.isFinite).reduce((a,b)=>a+b,0);
  const production = /prod/i.test(String(resolved.environment || resolved.namespace || ""));
  const score = bounded((namespaces.size * 10) + (dependencies.size * 8) + Math.min(traffic / 100, 25) + Math.min(userImpact / 1000, 25) + (production ? 25 : 0), 0, 100);
  const level = score >= 75 ? "CRITICAL" : score >= 50 ? "HIGH" : score >= 25 ? "MEDIUM" : "LOW";
  return evolve(context, { blastRadius: { score: Math.round(score), level, namespaces: [...namespaces], dependencies: [...dependencies], trafficVolume: traffic, estimatedAffectedUsers: userImpact, production } }, "BlastRadiusCalculatorAgent");
}

module.exports = { calculate };
