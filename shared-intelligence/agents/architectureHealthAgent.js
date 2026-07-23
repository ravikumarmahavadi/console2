"use strict";

const PENALTY = { CRITICAL: 20, HIGH: 12, MEDIUM: 6, LOW: 2, INFO: 0 };

function assess(context, evidence, findings = []) {
  const penalty = findings.reduce((sum, finding) => sum + (PENALTY[finding.severity] || 4), 0);
  const score = Math.max(0, Math.min(100, 100 - penalty));
  const counts = findings.reduce((acc, finding) => {
    acc[finding.severity] = (acc[finding.severity] || 0) + 1;
    return acc;
  }, { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 });
  const automatable = findings.filter(finding => (finding.remediationPlan?.steps || []).length > 0).length;
  return {
    score,
    level: score >= 90 ? "HEALTHY" : score >= 70 ? "WATCH" : score >= 45 ? "AT_RISK" : "CRITICAL",
    counts,
    findingCount: findings.length,
    automatableFindings: automatable,
    recommendationOnlyFindings: findings.length - automatable,
    flowCoverage: {
      nodes: evidence.graph?.nodes?.length || 0,
      edges: evidence.graph?.edges?.length || 0,
      workloads: evidence.namespaceFacts?.workloadCount || 0,
      services: evidence.namespaceFacts?.serviceCount || 0,
      pods: evidence.namespaceFacts?.podCount || 0
    },
    namespace: context.namespace
  };
}

module.exports = { assess };
