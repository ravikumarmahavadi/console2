"use strict";

const ARCHITECTURE_INTENTS = new Set([
  "ARCHITECTURE_ANALYSIS",
  "ARCHITECTURE_FINDINGS",
  "ARCHITECTURE_HEALTH",
  "ARCHITECTURE_FLOW_ANALYSIS",
  "ARCHITECTURE_ROOT_CAUSE",
  "ARCHITECTURE_RECOMMENDATION",
  "ARCHITECTURE_FIX"
]);

const SEVERITY_RANK = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, INFO: 0 };

function isArchitectureIntent(intent) {
  return ARCHITECTURE_INTENTS.has(String(intent || "").toUpperCase());
}

function flattenClusters(platform = {}) {
  const rows = [];
  for (const project of platform.projects || []) {
    for (const environment of project.environments || []) {
      for (const cluster of environment.clusters || []) rows.push({ project, environment, cluster });
    }
  }
  return rows;
}

function textEquals(left, right) {
  return String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();
}

function explicitScopeFromQuestion(question, platform = {}) {
  const q = String(question || "").toLowerCase().replace(/\s+/g, " ").trim();
  const scope = {};
  const projectMatch = q.match(/\bproject\s*([0-9]+)\b/) || q.match(/\bproject([0-9]+)\b/);
  if (projectMatch) scope.projectName = `Project ${projectMatch[1]}`;

  if (/\bprod(?:uction)?\b/.test(q)) scope.envName = "PROD";
  else if (/\bpre(?:prod|[- ]?production)?\b/.test(q)) scope.envName = "PRE";
  else if (/\bint(?:egration)?\b/.test(q)) scope.envName = "INT";
  else if (/\buat\b/.test(q)) scope.envName = "UAT";
  else if (/\bdev(?:elopment)?\b/.test(q)) scope.envName = "DEV";

  const clusterMatch = q.match(/\bcluster\s*([0-9]+)\b/) || q.match(/\bcluster([0-9]+)\b/);
  if (clusterMatch) scope.clusterName = `Cluster ${clusterMatch[1]}`;

  const namespaces = flattenClusters(platform).map(row => row.cluster.namespace).filter(Boolean).sort((a, b) => b.length - a.length);
  const namespace = namespaces.find(name => q.includes(String(name).toLowerCase()));
  if (namespace) scope.namespace = namespace;
  return scope;
}

function cleanUiScope(input = {}) {
  return {
    ...(input.projectName || input.project ? { projectName: input.projectName || input.project } : {}),
    ...(input.envName || input.environment ? { envName: input.envName || input.environment } : {}),
    ...(input.clusterName || input.cluster ? { clusterName: input.clusterName || input.cluster } : {}),
    ...(input.namespace ? { namespace: input.namespace } : {})
  };
}

function resolveScope(question, classifier = {}, platform = {}, uiScopeInput = {}) {
  const explicit = explicitScopeFromQuestion(question, platform);
  const classified = classifier.scope || {};
  const uiScope = cleanUiScope(uiScopeInput);
  let scope = { ...uiScope, ...classified, ...explicit };

  // A broader scope explicitly requested in the question must not be silently narrowed
  // by the namespace currently selected in the UI.
  if (explicit.projectName && !explicit.namespace) {
    delete scope.namespace;
    if (!explicit.envName) delete scope.envName;
    if (!explicit.clusterName) delete scope.clusterName;
  } else if (explicit.envName && !explicit.namespace) {
    delete scope.namespace;
    if (!explicit.clusterName) delete scope.clusterName;
  } else if (explicit.clusterName && !explicit.namespace) {
    delete scope.namespace;
  }

  // Normalize common UI labels without inventing scope.
  if (scope.envName) scope.envName = String(scope.envName).toUpperCase();
  return scope;
}

function filterTargets(rows, scope = {}) {
  return rows.filter(({ project, environment, cluster }) => {
    if (scope.projectName && !textEquals(project.name, scope.projectName)) return false;
    if (scope.envName && !textEquals(environment.name, scope.envName)) return false;
    if (scope.clusterName && !textEquals(cluster.name, scope.clusterName)) return false;
    if (scope.namespace && !textEquals(cluster.namespace, scope.namespace)) return false;
    return true;
  });
}

function scopeLabel(scope = {}) {
  return [scope.projectName, scope.envName, scope.clusterName, scope.namespace].filter(Boolean).join(" → ") || "selected Kubernetes scope";
}

function compactEvidence(evidence) {
  if (evidence == null) return "See live architecture evidence.";
  if (typeof evidence === "string") return evidence.replace(/\s+/g, " ").slice(0, 260);
  if (Array.isArray(evidence)) return evidence.map(compactEvidence).filter(Boolean).slice(0, 4).join("; ");
  if (typeof evidence === "object") {
    return Object.entries(evidence)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .slice(0, 7)
      .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : value}`)
      .join("; ")
      .slice(0, 320) || "See live architecture evidence.";
  }
  return String(evidence);
}

function findingLine(item, index, intent) {
  const finding = item.finding;
  const location = `${item.projectName} → ${item.environmentName} → ${item.clusterName} / ${item.namespace}`;
  const risk = finding.risk?.level || finding.severity || "UNKNOWN";
  const affected = finding.impact?.affected || [];
  const policyReasons = finding.policy?.reasons || [];
  const canExecute = finding.policy?.canExecute === true;
  const fix = finding.recommendation?.exactFix || finding.recommendation?.gitOpsCommand || "Owner-reviewed GitOps change required.";
  const targetFlow = (finding.targetArchitecture?.recommendedFlow || []).join("; ");

  if (intent === "ARCHITECTURE_ROOT_CAUSE") {
    return `${index + 1}. [${risk}] ${location} — ${finding.nodeId || "namespace"}\n   Root cause: ${finding.rootCause}\n   Evidence: ${compactEvidence(finding.evidence)}\n   Impact: ${finding.impact?.blastRadius || "RESOURCE"}; affected: ${affected.join(", ") || "selected resource"}`;
  }

  if (["ARCHITECTURE_RECOMMENDATION", "ARCHITECTURE_FIX"].includes(intent)) {
    return `${index + 1}. [${risk}] ${location} — ${finding.nodeId || "namespace"}\n   Issue: ${finding.rootCause}\n   Recommended target: ${targetFlow || finding.recommendation?.summary || "See target architecture."}\n   Fix: ${fix}\n   Execution: ${canExecute ? "Policy allows execution when approval requirements are satisfied." : policyReasons.join(" ") || "Recommendation only; no safe automatic action."}`;
  }

  if (intent === "ARCHITECTURE_FLOW_ANALYSIS") {
    return `${index + 1}. [${risk}] ${location} — ${finding.nodeId || "namespace"}\n   Flow issue: ${(finding.ruleIds || []).join(", ")}\n   Why risky: ${finding.rootCause}\n   Better flow: ${targetFlow || finding.recommendation?.summary || "See recommendation."}`;
  }

  return `${index + 1}. [${risk}] ${location} — ${finding.nodeId || "namespace"}\n   Issue: ${finding.rootCause}\n   Evidence: ${compactEvidence(finding.evidence)}\n   Impact: ${finding.impact?.blastRadius || "RESOURCE"}; affected: ${affected.join(", ") || "selected resource"}\n   Suggested fix: ${finding.recommendation?.summary || fix}\n   Policy: ${canExecute ? "Approval-gated executable fix available." : policyReasons.join(" ") || "Recommendation-only change."}`;
}

function buildAnswer({ intent, scope, analyses, findings, errors }) {
  const label = scopeLabel(scope);
  const findingCount = findings.length;
  const critical = findings.filter(item => (item.finding.risk?.level || item.finding.severity) === "CRITICAL").length;
  const high = findings.filter(item => (item.finding.risk?.level || item.finding.severity) === "HIGH").length;
  const automatable = findings.filter(item => (item.finding.remediationPlan?.steps || []).length > 0).length;
  const nodes = analyses.reduce((sum, item) => sum + Number(item.analysis.graph?.nodes?.length || 0), 0);
  const edges = analyses.reduce((sum, item) => sum + Number(item.analysis.graph?.edges?.length || 0), 0);
  const avgScore = analyses.length
    ? Math.round(analyses.reduce((sum, item) => sum + Number(item.analysis.architectureHealth?.score || 0), 0) / analyses.length)
    : 0;

  if (!findingCount) {
    const suffix = errors.length ? ` ${errors.length} namespace(s) could not be analysed: ${errors.map(item => `${item.namespace}: ${item.error}`).join("; ")}.` : "";
    return `No architecture findings were detected from the currently implemented deterministic rules for ${label}. Analysed ${analyses.length} namespace(s), ${nodes} architecture node(s), and ${edges} dependency edge(s). Architecture health score: ${avgScore || 100}/100.${suffix}`;
  }

  const heading = intent === "ARCHITECTURE_ROOT_CAUSE"
    ? `Architecture root-cause analysis for ${label}`
    : intent === "ARCHITECTURE_RECOMMENDATION"
      ? `Architecture recommendations for ${label}`
      : intent === "ARCHITECTURE_FIX"
        ? `Governed architecture remediation plan for ${label}`
        : intent === "ARCHITECTURE_FLOW_ANALYSIS"
          ? `Architecture flow analysis for ${label}`
          : `Architecture analysis for ${label}`;

  const lines = [
    `${heading}: ${findingCount} finding(s) across ${analyses.length} namespace(s).`,
    `Risk summary: CRITICAL ${critical}, HIGH ${high}. Architecture health score: ${avgScore}/100. Flow coverage: ${nodes} node(s), ${edges} edge(s).`,
    `Governed remediation: ${automatable} finding(s) have executable approval-gated steps; ${findingCount - automatable} require GitOps or owner review.`,
    ""
  ];

  findings.slice(0, 10).forEach((item, index) => lines.push(findingLine(item, index, intent), ""));
  if (findings.length > 10) lines.push(`${findings.length - 10} additional finding(s) are available in K8S Architecture.`);
  if (errors.length) lines.push(`Partial analysis warning: ${errors.map(item => `${item.namespace}: ${item.error}`).join("; ")}`);
  lines.push("Safe changes remain maker-checker/approval gated and use the existing Kubernetes connector, validation, rollback, and audit path.");
  return lines.join("\n").trim();
}

async function answerArchitectureQuestion(options = {}) {
  const {
    question,
    classifier = {},
    platformInventory = {},
    requestedScope = {},
    orchestrator
  } = options;

  if (!orchestrator || typeof orchestrator.analyzeArchitecture !== "function") {
    throw new Error("ArchitectureOrchestrator is required for architecture Ask AI analysis");
  }

  const scope = resolveScope(question, classifier, platformInventory, requestedScope);
  const allTargets = flattenClusters(platformInventory);
  const targets = filterTargets(allTargets, scope);

  if (!targets.length) {
    return {
      built: {
        answer: `I could not find a live Kubernetes architecture scope matching ${scopeLabel(scope)}. Verify the Project, Environment, Cluster, or Namespace selection.`,
        intent: "ARCHITECTURE_SCOPE_NOT_FOUND",
        router: { ...classifier, scope, source: classifier.source || "architecture-router" }
      },
      architecture: { scope, analyses: [], findings: [], errors: [] }
    };
  }

  const analyses = [];
  const errors = [];
  for (const target of targets) {
    try {
      const analysis = await orchestrator.analyzeArchitecture({
        namespace: target.cluster.namespace,
        cluster: target.cluster.name,
        environment: target.environment.name,
        requestedBy: "K8S Ask AI"
      });
      analyses.push({
        projectName: target.project.name,
        environmentName: target.environment.name,
        clusterName: target.cluster.name,
        namespace: target.cluster.namespace,
        analysis
      });
    } catch (error) {
      errors.push({ namespace: target.cluster.namespace, error: error.message });
    }
  }

  const findings = analyses
    .flatMap(item => (item.analysis.findings || []).map(finding => ({ ...item, finding })))
    .sort((a, b) => {
      const aRank = SEVERITY_RANK[a.finding.risk?.level] ?? SEVERITY_RANK[a.finding.severity] ?? 0;
      const bRank = SEVERITY_RANK[b.finding.risk?.level] ?? SEVERITY_RANK[b.finding.severity] ?? 0;
      return bRank - aRank || Number(b.finding.risk?.score || 0) - Number(a.finding.risk?.score || 0);
    });

  const intent = isArchitectureIntent(classifier.intent) ? classifier.intent : "ARCHITECTURE_ANALYSIS";
  const answer = analyses.length
    ? buildAnswer({ intent, scope, analyses, findings, errors })
    : `Architecture analysis could not complete for ${scopeLabel(scope)}. ${errors.map(item => `${item.namespace}: ${item.error}`).join("; ")}`;

  return {
    built: {
      answer,
      intent,
      router: {
        ...classifier,
        intent,
        scope,
        source: classifier.source || "architecture-router",
        architectureNamespaces: targets.map(item => item.cluster.namespace)
      }
    },
    architecture: {
      scope,
      namespaceCount: analyses.length,
      findingCount: findings.length,
      analyses,
      findings: findings.map(item => ({
        projectName: item.projectName,
        environmentName: item.environmentName,
        clusterName: item.clusterName,
        namespace: item.namespace,
        finding: item.finding
      })),
      errors
    }
  };
}

module.exports = {
  ARCHITECTURE_INTENTS,
  isArchitectureIntent,
  explicitScopeFromQuestion,
  resolveScope,
  filterTargets,
  answerArchitectureQuestion
};
