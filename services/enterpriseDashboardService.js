"use strict";

const fs = require("fs");
const path = require("path");
const { buildCommandCenter } = require("./devOpsCommandCenterService");
const { safeReadServiceMappings } = require("./serviceMappingReadService");

const ROOT = path.join(__dirname, "..");

function safeJson(relativePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8"));
  } catch {
    return fallback;
  }
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, fallback = "") {
  const output = String(value ?? "").trim();
  return output || fallback;
}

function severityRank(value) {
  return { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }[text(value).toUpperCase()] || 0;
}

function architectureSnapshot() {
  const payload = safeJson("data/architecture-findings.json", {});
  const namespacePayload = payload && payload.namespaces && typeof payload.namespaces === "object" ? payload.namespaces : payload;
  const entries = Object.entries(namespacePayload || {}).filter(([, item]) => item && typeof item === "object");
  const environments = entries.map(([namespace, item]) => {
    const findings = asArray(item.findings);
    const counts = findings.reduce((acc, finding) => {
      const severity = text(finding.severity, "LOW").toUpperCase();
      acc[severity] = (acc[severity] || 0) + 1;
      return acc;
    }, { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 });
    return {
      namespace,
      healthScore: Number(item.architectureHealth?.score ?? 0),
      healthLevel: text(item.architectureHealth?.level, findings.length ? "AT_RISK" : "UNKNOWN"),
      findings: findings.length,
      counts,
      generatedAt: item.generatedAt || null
    };
  });

  const findings = entries.flatMap(([namespace, item]) => asArray(item.findings).map(finding => ({
    id: text(finding.id, `${namespace}-${Math.random()}`),
    namespace,
    severity: text(finding.severity, "MEDIUM").toUpperCase(),
    category: text(finding.category, "ARCHITECTURE"),
    title: text(finding.rootCause, "Architecture finding"),
    recommendation: text(finding.recommendation?.summary || finding.recommendation?.action || finding.remediationPlan?.summary, "Review architecture evidence."),
    confidence: finding.confidence ?? null,
    generatedAt: item.generatedAt || null
  })));

  return {
    environments,
    findings: findings.sort((a, b) => severityRank(b.severity) - severityRank(a.severity)),
    counts: findings.reduce((acc, finding) => {
      acc[finding.severity] = (acc[finding.severity] || 0) + 1;
      return acc;
    }, { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 })
  };
}

function auditRecords() {
  const files = [
    "data/healing-audit.json",
    "data/live-healing-audit.json",
    "agents/healing-audit-log.json",
    "agents/healing-history.json"
  ];
  return files.flatMap(file => asArray(safeJson(file, [])).map(record => ({ ...record, __source: file })));
}

function normalizedAuditStatus(record) {
  return text(record.finalStatus || record.status || record.policyDecision || record.execution?.status, "UNKNOWN").toUpperCase();
}

function metricAvailability(value, reason) {
  return value === null || value === undefined
    ? { available: false, value: null, label: reason || "No Live Data" }
    : { available: true, value, label: String(value) };
}

function kpi(id, label, status, tone, value, supporting, source, availabilityReason = null) {
  const availability = metricAvailability(value, availabilityReason);
  return {
    id,
    label,
    status,
    tone,
    value: availability.value,
    valueLabel: availability.available ? String(value) : availability.label,
    available: availability.available,
    supporting,
    source
  };
}

function stage2Readiness(commandCenter, mappings) {
  const integrationMap = Object.fromEntries(asArray(commandCenter.integrations).map(item => [item.id, item]));
  const readiness = [
    { id: "kubernetes", label: "Kubernetes runtime evidence", ready: Boolean(commandCenter.diagnostics?.kubernetesAvailable), requirement: "Live Kubernetes read access" },
    { id: "delivery", label: "Delivery history and release metrics", ready: Boolean(integrationMap["github-enterprise"]?.configured && (integrationMap.jenkins?.configured || integrationMap.harness?.configured)), requirement: "GitHub Enterprise plus Jenkins or Harness" },
    { id: "monitoring", label: "Observability and SLO evidence", ready: Boolean(integrationMap.prometheus?.configured || integrationMap.grafana?.configured), requirement: "Prometheus, Grafana, Splunk, or Dynatrace" },
    { id: "itsm", label: "Incident and change correlation", ready: Boolean(integrationMap.jira?.configured || integrationMap.servicenow?.configured), requirement: "Jira or ServiceNow" },
    { id: "journeys", label: "Customer journey impact", ready: mappings.some(item => item.customerJourney && item.customerJourney !== "Not Configured"), requirement: "Journey → service → workload mapping" },
    { id: "history", label: "Validated historical KPI trends", ready: false, requirement: "Scheduled metric snapshots and approved KPI definitions" }
  ];
  return {
    readyCount: readiness.filter(item => item.ready).length,
    total: readiness.length,
    items: readiness
  };
}

function makeRiskRows(commandCenter, architecture) {
  const incidentRisks = asArray(commandCenter.incidents).map(item => ({
    id: item.id,
    risk: `${item.resourceKind}: ${item.resourceName}`,
    area: "Runtime",
    severity: item.severity,
    trend: "Current",
    status: item.status,
    evidence: item.rootCause,
    targetView: "incidents"
  }));
  const architectureRisks = architecture.findings.map(item => ({
    id: item.id,
    risk: item.title,
    area: item.category.replace(/_/g, " "),
    severity: item.severity,
    trend: "Open",
    status: "OPEN",
    evidence: item.recommendation,
    targetView: "architecture"
  }));
  const seen = new Set();
  return [...incidentRisks, ...architectureRisks]
    .filter(item => {
      const key = `${item.area}/${item.risk}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
    .slice(0, 8);
}

function makeGovernanceGaps(commandCenter, architecture, pendingApprovals) {
  const gaps = [];
  if (!commandCenter.diagnostics?.kubernetesAvailable) {
    gaps.push({ gap: "Live Kubernetes evidence unavailable", category: "Evidence", severity: "HIGH", status: "OPEN", action: "Configure read-only cluster access" });
  }
  if (architecture.counts.CRITICAL || architecture.counts.HIGH) {
    gaps.push({ gap: `${architecture.counts.CRITICAL + architecture.counts.HIGH} high/critical architecture findings`, category: "Architecture", severity: architecture.counts.CRITICAL ? "CRITICAL" : "HIGH", status: "OPEN", action: "Review Architecture View" });
  }
  if (pendingApprovals.length) {
    gaps.push({ gap: `${pendingApprovals.length} governed action(s) awaiting approval`, category: "Approval", severity: "MEDIUM", status: "OPEN", action: "Review approval queue" });
  }
  const configured = asArray(commandCenter.integrations).filter(item => item.configured).length;
  const total = asArray(commandCenter.integrations).length;
  if (configured < total) {
    gaps.push({ gap: `${total - configured} evidence connector(s) not configured`, category: "Integration", severity: "MEDIUM", status: "OPEN", action: "Review integration readiness" });
  }
  gaps.push({ gap: "Persona roles are UI views until enterprise SSO/RBAC is connected", category: "Access", severity: "MEDIUM", status: "STAGE_2", action: "Connect OIDC/SSO and backend role enforcement" });
  return gaps.slice(0, 6);
}

function makeExecutiveActions(risks, governanceGaps, commandCenter) {
  const actions = [];
  const topRisk = risks[0];
  if (topRisk) actions.push({ priority: "P1", title: "Address highest operational risk", description: topRisk.risk, owner: "Platform Engineering", due: "Today", targetView: topRisk.targetView || "risks" });
  const architectureRisk = risks.find(item => item.targetView === "architecture");
  if (architectureRisk) actions.push({ priority: "P2", title: "Review architecture control gaps", description: architectureRisk.risk, owner: "Architecture & SRE", due: "2 Days", targetView: "architecture" });
  const pending = asArray(commandCenter.incidents).filter(item => /WAITING|APPROVAL/.test(item.status));
  if (pending.length) actions.push({ priority: "P1", title: "Review pending remediation approvals", description: `${pending.length} governed action(s) require maker-checker review.`, owner: "Remediation Approver", due: "Today", targetView: "approvals" });
  const connectorGap = governanceGaps.find(item => item.category === "Integration");
  if (connectorGap) actions.push({ priority: "P3", title: "Complete evidence integrations", description: connectorGap.gap, owner: "DevOps Tooling", due: "This Sprint", targetView: "integrations" });
  if (!actions.length) actions.push({ priority: "P3", title: "Continue platform monitoring", description: "No critical leadership action is currently derived from validated evidence.", owner: "Platform Operations", due: "Ongoing", targetView: "platform-health" });
  return actions.slice(0, 5);
}

async function buildEnterpriseDashboard() {
  const commandCenter = await buildCommandCenter();
  const architecture = architectureSnapshot();
  const audits = auditRecords();
  const mappingsPayload = safeReadServiceMappings();
  const mappings = asArray(mappingsPayload.mappings);
  const incidents = asArray(commandCenter.incidents);
  const openIncidents = incidents.filter(item => /DETECTED|INVESTIGATING|WAITING|APPROVAL|FAILED|BLOCKED/.test(item.status));
  const productionIncidents = openIncidents.filter(item => /prod/i.test(`${item.environment} ${item.namespace}`));
  const criticalIncidents = openIncidents.filter(item => item.severity === "CRITICAL");
  const pendingApprovals = incidents.filter(item => /WAITING|APPROVAL/.test(item.status));
  const highArchitecture = architecture.counts.CRITICAL + architecture.counts.HIGH;
  const operationalRiskCount = criticalIncidents.length + highArchitecture;
  const kubernetesAvailable = Boolean(commandCenter.diagnostics?.kubernetesAvailable);
  const platformStatus = !kubernetesAvailable ? "Unknown" : (criticalIncidents.length ? "At Risk" : (openIncidents.length ? "Attention" : "Good"));
  const platformTone = !kubernetesAvailable ? "neutral" : (criticalIncidents.length ? "danger" : (openIncidents.length ? "warning" : "success"));
  const productionStatus = !kubernetesAvailable ? "Unknown" : (productionIncidents.some(item => item.severity === "CRITICAL") ? "High" : (productionIncidents.length ? "Medium" : "Low"));
  const productionTone = productionStatus === "High" ? "danger" : productionStatus === "Medium" ? "warning" : productionStatus === "Low" ? "success" : "neutral";
  const risks = makeRiskRows(commandCenter, architecture);
  const governanceGaps = makeGovernanceGaps(commandCenter, architecture, pendingApprovals);
  const readiness = stage2Readiness(commandCenter, mappings);

  const healthyServicesMetric = commandCenter.summary.find(item => item.id === "healthy-services");
  const workloadMetric = commandCenter.summary.find(item => item.id === "k8s-workloads");
  const healedMetric = commandCenter.summary.find(item => item.id === "auto-healed");

  const kpis = [
    kpi("platform-health", "Platform Health", platformStatus, platformTone, healthyServicesMetric?.value ?? null, healthyServicesMetric?.meta || "Live Kubernetes evidence", "Kubernetes API + governed audit", kubernetesAvailable ? null : "Unavailable"),
    kpi("production-impact", "Production Impact", productionStatus, productionTone, kubernetesAvailable ? productionIncidents.length : null, kubernetesAvailable ? `${productionIncidents.length} open production finding(s)` : "Live runtime evidence unavailable", "Runtime incidents filtered to PROD", "Unavailable"),
    kpi("customer-journey-risk", "Customer Journey Risk", "Mapping Required", "warning", null, "Business journey mappings are required before impact can be asserted.", "Customer journey mapping", "Mapping Required"),
    kpi("release-confidence", "Release Confidence", "Insufficient History", "info", null, "Requires validated GitHub and pipeline execution history.", "Delivery integrations + KPI definition", "Insufficient History"),
    kpi("operational-risk", "Operational Risk", operationalRiskCount ? (architecture.counts.CRITICAL || criticalIncidents.length ? "High" : "Medium") : "Low", operationalRiskCount ? "warning" : "success", operationalRiskCount, `${criticalIncidents.length} critical runtime + ${highArchitecture} high/critical architecture`, "Runtime + architecture evidence")
  ];

  const environments = architecture.environments.length
    ? architecture.environments.map(item => ({
        name: item.namespace,
        status: item.healthLevel,
        score: item.healthScore,
        incidents: openIncidents.filter(incident => incident.namespace === item.namespace).length,
        findings: item.findings,
        source: "Architecture analysis snapshot"
      }))
    : commandCenter.filters.environments.map(name => ({ name, status: kubernetesAvailable ? "OBSERVED" : "UNKNOWN", score: null, incidents: openIncidents.filter(item => item.environment === name).length, findings: 0, source: "Runtime evidence" }));

  const trendMetrics = [
    { id: "deployment-success", label: "Deployment Success Rate", value: null, unit: "%", state: "INSUFFICIENT_HISTORY", direction: null, source: "Stage 2: pipeline history" },
    { id: "change-failure", label: "Change Failure Rate", value: null, unit: "%", state: "INSUFFICIENT_HISTORY", direction: null, source: "Stage 2: deployment-to-incident correlation" },
    { id: "mttd", label: "Mean Time to Detect", value: null, unit: "", state: "INSUFFICIENT_HISTORY", direction: null, source: "Stage 2: monitoring and incident history" },
    { id: "mttr", label: "Mean Time to Resolve", value: null, unit: "", state: "INSUFFICIENT_HISTORY", direction: null, source: "Stage 2: validated incident lifecycle" },
    { id: "open-incidents", label: "Open Incidents", value: openIncidents.length, unit: "", state: "LIVE", direction: null, source: "Runtime + governed audit" },
    { id: "auto-healed", label: "Auto-Healed (24h)", value: healedMetric?.value ?? null, unit: "", state: healedMetric?.value === null ? "NO_AUDIT_DATA" : "LIVE", direction: null, source: "Governed audit history" }
  ];

  return {
    success: true,
    generatedAt: new Date().toISOString(),
    version: "V24_ENTERPRISE_INTELLIGENCE_UI",
    dataPolicy: "Validated evidence only. Unavailable Stage 2 KPIs remain explicitly unavailable.",
    filters: {
      projects: commandCenter.filters.projects,
      environments: ["ALL", ...commandCenter.filters.environments.filter(item => item !== "ALL")],
      ranges: ["Last 24 Hours", "Last 7 Days", "Last 30 Days", "Last 90 Days"]
    },
    kpis,
    headlineMetrics: {
      services: healthyServicesMetric?.value ?? null,
      workloads: workloadMetric?.value ?? null,
      openIncidents: openIncidents.length,
      pendingApprovals: pendingApprovals.length,
      highRisks: operationalRiskCount,
      totalMappings: mappings.length,
      configuredIntegrations: asArray(commandCenter.integrations).filter(item => item.configured).length,
      totalIntegrations: asArray(commandCenter.integrations).length
    },
    risks,
    governanceGaps,
    executiveActions: makeExecutiveActions(risks, governanceGaps, commandCenter),
    trendMetrics,
    trendSeries: [],
    environments,
    incidents: incidents.slice(0, 20),
    approvals: pendingApprovals,
    integrations: commandCenter.integrations,
    deliveryFlow: commandCenter.flow,
    recommendations: commandCenter.recommendations,
    readiness,
    reports: [
      { id: "executive", title: "Executive Summary", description: "Platform health, production impact, risk, governance gaps, and leadership actions.", format: "JSON/Print", available: true },
      { id: "management", title: "Management Operations Report", description: "Environment health, incidents, approvals, delivery readiness, and team actions.", format: "JSON/Print", available: true },
      { id: "technical", title: "Technical Incident Evidence", description: "Runtime incident evidence and recommended technical drill-down.", format: "JSON/Print", available: true },
      { id: "governance", title: "Governance & Control Report", description: "Guardrails, pending approvals, architecture risks, and evidence gaps.", format: "JSON/Print", available: true },
      { id: "weekly-trend", title: "Weekly Trend Report", description: "Requires scheduled historical metric snapshots.", format: "Stage 2", available: false }
    ],
    sources: {
      commandCenter: commandCenter.source,
      architecture: architecture.environments.length ? "data/architecture-findings.json" : "No architecture snapshot",
      auditRecords: audits.length,
      serviceMappings: mappings.length
    }
  };
}

module.exports = { buildEnterpriseDashboard };
