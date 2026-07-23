"use strict";

const BASE = { INFO: 10, LOW: 20, MEDIUM: 42, HIGH: 66, CRITICAL: 86 };

function assess(context, finding, impact) {
  const env = String(context.environment || context.namespace || "dev").toLowerCase();
  const production = env.includes("prod") && !env.includes("preprod");
  let score = BASE[finding.severity] || 42;
  if (impact.blastRadius === "MULTI_SERVICE") score += 12;
  if (impact.blastRadius === "NAMESPACE") score += 10;
  if (impact.criticalPath) score += 8;
  if (production) score += 12;
  if (finding.manualReview) score -= 4;
  score = Math.max(0, Math.min(100, score));
  return {
    score,
    level: score >= 85 ? "CRITICAL" : score >= 65 ? "HIGH" : score >= 35 ? "MEDIUM" : "LOW",
    production,
    factors: { designSeverity: finding.severity, blastRadius: impact.blastRadius, criticalPath: impact.criticalPath, environment: env, confidence: finding.confidence }
  };
}

module.exports = { assess };
