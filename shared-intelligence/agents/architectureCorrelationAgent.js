"use strict";

const SEVERITY = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

function correlate(findings = []) {
  const groups = new Map();
  for (const finding of findings) {
    const key = `${finding.nodeId || finding.edgeId || "namespace"}|${finding.category || "GENERAL"}`;
    const group = groups.get(key) || [];
    group.push(finding);
    groups.set(key, group);
  }

  return [...groups.values()].map(group => {
    const strongest = [...group].sort((a, b) => (SEVERITY[b.severity] || 0) - (SEVERITY[a.severity] || 0))[0];
    const evidence = [...new Set(group.flatMap(item => item.evidence || []))];
    const confidence = Math.min(0.99, Math.max(...group.map(item => item.confidence || 0.5)) + Math.max(0, group.length - 1) * 0.03);
    return {
      ruleIds: group.map(item => item.ruleId),
      nodeId: strongest.nodeId,
      edgeId: strongest.edgeId,
      category: strongest.category,
      severity: strongest.severity,
      confidence: Number(confidence.toFixed(2)),
      manualReview: group.some(item => item.manualReview),
      patternStrength: group.length > 1 ? "CORRELATED" : "DIRECT",
      evidence,
      facts: Object.assign({}, ...group.map(item => item.facts || {})),
      descriptions: group.map(item => item.description),
      recommendationHints: group.map(item => item.recommendationHint).filter(Boolean)
    };
  });
}

module.exports = { correlate };
