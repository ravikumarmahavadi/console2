"use strict";

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { safeReadServiceMappings } = require("./serviceMappingReadService");
const { getLiveIntegration } = require("../integrations/liveDeliveryIntegrationService");

const execFileAsync = promisify(execFile);
const ROOT = path.join(__dirname, "..");
const READ_TIMEOUT_MS = Math.max(1000, Number(process.env.COMMAND_CENTER_KUBECTL_TIMEOUT_MS || 6000));
const MAX_BUFFER = 5 * 1024 * 1024;

function text(value, fallback = "") { const output = String(value ?? "").trim(); return output || fallback; }
function safeJsonFile(relativePath, fallback) { try { return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8")); } catch { return fallback; } }
function configured(...names) { return names.some(name => { const value = text(process.env[name]); return value && !/^(replace-|paste_|your-|https:\/\/your-)/i.test(value); }); }

async function kubectlJson(args) {
  try {
    const { stdout } = await execFileAsync("kubectl", args, { encoding: "utf8", timeout: READ_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true });
    return { available: true, data: JSON.parse(stdout), error: null };
  } catch (error) { return { available: false, data: { items: [] }, error: error?.code === "ENOENT" ? "kubectl is unavailable." : "Live Kubernetes data is unavailable." }; }
}
function containerIssue(pod) {
  for (const status of pod?.status?.containerStatuses || []) {
    if (status?.state?.waiting?.reason) return status.state.waiting.reason;
    if (status?.state?.terminated && Number(status.state.terminated.exitCode || 0) !== 0) return status.state.terminated.reason || `ExitCode${status.state.terminated.exitCode}`;
  }
  return text(pod?.status?.reason) || text(pod?.status?.phase, "Unknown");
}
function podHealthy(pod) { const phase = text(pod?.status?.phase); if (phase === "Succeeded") return true; if (phase !== "Running") return false; const statuses = pod?.status?.containerStatuses || []; return statuses.length === 0 || statuses.every(status => status.ready === true); }
function deploymentHealthy(deployment) { const desired = Number(deployment?.spec?.replicas ?? 1); const available = Number(deployment?.status?.availableReplicas || 0); const updated = Number(deployment?.status?.updatedReplicas || 0); return desired === 0 || (available >= desired && updated >= desired); }
function endpointHealthy(endpoint) { return (endpoint?.subsets || []).some(subset => Array.isArray(subset.addresses) && subset.addresses.length > 0); }
function issueSeverity(reason) { const value = text(reason).toLowerCase(); if (/crashloop|imagepull|errimage|failed|unavailable|oom|evicted|backoff/.test(value)) return "CRITICAL"; if (/pending|unknown|notready|endpoint|probe|restart/.test(value)) return "HIGH"; return "MEDIUM"; }

function readAuditRecords() {
  return ["data/healing-audit.json", "data/live-healing-audit.json", "agents/healing-audit-log.json", "agents/healing-history.json"].flatMap(file => {
    const payload = safeJsonFile(file, []); return Array.isArray(payload) ? payload.map(record => ({ ...record, __source: file })) : [];
  });
}
function recordStatus(record) { return text(record.finalStatus || record.status || record.policyDecision || record.execution?.status, "DETECTED").toUpperCase(); }
function auditIncident(record, index) {
  const status = recordStatus(record); const service = text(record.service || record.targetName, "Kubernetes Resource"); const createdAt = text(record.createdAt || record.timestamp || record.auditedAt) || new Date(0).toISOString();
  return { id: text(record.runId || record.auditId || record.id, `AUDIT-${index + 1}`), service, environment: text(record.environment, "Unavailable"), namespace: text(record.namespace, "Unavailable"), resourceKind: text(record.targetKind, "Resource"), resourceName: text(record.targetName, service), status, severity: /failed|blocked/i.test(status) ? "CRITICAL" : "HIGH", risk: "HIGH", confidence: text(record.rootCause?.confidence, "Unavailable"), rootCause: text(record.rootCause?.summary || record.rootCause || record.issue || record.policyReason, "Evidence requires review."), suggestedAction: text(record.action || record.recommendation?.action, "Review evidence"), updatedAt: createdAt, source: record.__source, timeline: [{ time: createdAt, label: "Evidence recorded" }] };
}
function currentIssueIncident(issue, index) {
  const now = new Date().toISOString();
  return { id: `LIVE-${text(issue.namespace, "cluster")}-${text(issue.name, String(index + 1))}`.replace(/[^a-z0-9-]/gi, "-"), service: issue.name, environment: "UNKNOWN", namespace: issue.namespace, resourceKind: issue.kind, resourceName: issue.name, status: "DETECTED", severity: issueSeverity(issue.reason), risk: issueSeverity(issue.reason) === "CRITICAL" ? "HIGH" : "MEDIUM", confidence: "Live evidence", rootCause: issue.reason, suggestedAction: issue.kind === "Deployment" ? "Analyze rollout and last successful revision" : "Analyze live Kubernetes evidence", updatedAt: now, source: "KUBERNETES", primaryFailingTool: "KUBERNETES", symptomTool: "KUBERNETES", timeline: [{ time: now, label: "Live issue detected" }] };
}
function enterpriseIncident(record) {
  const primary = record.rootCause?.primaryHypothesis || {};
  const lifecycle = record.incident?.lifecycle || [];
  return {
    id: record.incidentId,
    service: record.context?.service || record.incident?.service || "Unresolved Service",
    environment: record.context?.environment || "UNKNOWN",
    namespace: record.context?.namespace || "Unavailable",
    resourceKind: "Cross-Tool Incident",
    resourceName: record.context?.resourceMap?.kubernetes?.deployment || record.context?.service || "Incident",
    status: record.status || record.incident?.status || "DETECTED",
    severity: record.incident?.severity === "UNKNOWN" ? (record.impact?.level === "CRITICAL" ? "CRITICAL" : "HIGH") : record.incident?.severity,
    risk: record.impact?.level || "UNKNOWN",
    confidence: primary.confidence ?? record.rootCause?.confidence ?? "Unavailable",
    rootCause: primary.cause || "Evidence collection is in progress.",
    suggestedAction: record.remediation?.summary || "Collect more evidence",
    updatedAt: record.updatedAt || record.createdAt,
    source: record.releaseCorrelation?.primaryFailingTool || record.rootCause?.rootCauseTool || "ENTERPRISE_ORCHESTRATOR",
    primaryFailingTool: record.releaseCorrelation?.primaryFailingTool || record.rootCause?.rootCauseTool || null,
    symptomTool: record.releaseCorrelation?.symptomTool || record.rootCause?.symptomTool || null,
    releaseTrace: record.releaseCorrelation || null,
    approval: record.approval || null,
    governance: record.governance || null,
    execution: record.execution || null,
    timeline: lifecycle.map(item => ({ time: item.at, label: item.state, actor: item.actor, detail: item.reason }))
  };
}

function integrationState(id, name, checks, mode = "READ_ONLY") { const ready = checks.every(Boolean); return { id, name, status: ready ? "CONFIGURED" : "NOT_CONFIGURED", label: ready ? "Configured" : "Not Configured", mode, configured: ready }; }
function integrationInventory(kubernetesAvailable) {
  return [
    integrationState("github-enterprise", "GitHub Enterprise", [configured("GHE_BASE_URL", "GITHUB_ENTERPRISE_URL", "GITHUB_API_URL", "GHE_API_BASE"), configured("GHE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GITHUB_TOKEN")]),
    integrationState("jenkins", "Jenkins", [configured("JENKINS_URL", "JENKINS_BASE_URL"), configured("JENKINS_USER", "JENKINS_USERNAME"), configured("JENKINS_API_TOKEN", "JENKINS_TOKEN")]),
    integrationState("harness", "Harness", [configured("HARNESS_API_KEY", "HARNESS_TOKEN"), configured("HARNESS_ACCOUNT_ID"), configured("HARNESS_ORG_ID"), configured("HARNESS_PROJECT_ID")]),
    { id: "kubernetes", name: "Kubernetes", status: kubernetesAvailable ? "CONNECTED" : "UNAVAILABLE", label: kubernetesAvailable ? "Connected" : "Unavailable", mode: "READ_WRITE_GOVERNED", configured: kubernetesAvailable },
    integrationState("prometheus", "Prometheus", [configured("PROMETHEUS_URL")]), integrationState("grafana", "Grafana", [configured("GRAFANA_URL"), configured("GRAFANA_API_TOKEN", "GRAFANA_TOKEN")]),
    integrationState("jira", "JIRA", [configured("JIRA_URL"), configured("JIRA_TOKEN", "JIRA_API_TOKEN")]), integrationState("servicenow", "ServiceNow", [configured("SERVICENOW_URL", "SNOW_URL"), configured("SERVICENOW_TOKEN", "SNOW_TOKEN", "SERVICENOW_USERNAME")]),
    integrationState("confluence", "Confluence", [configured("CONFLUENCE_URL"), configured("CONFLUENCE_TOKEN", "CONFLUENCE_API_TOKEN")])
  ];
}
function stage(id, name, status, detail, meta, tone, evidenceIds = []) { return { id, name, status, detail, meta, tone, evidenceIds }; }
function metric(id, label, value, meta, state = "neutral") { return { id, label, value, meta, state }; }
function tone(status) { const value = String(status || "").toUpperCase(); if (/FAIL|ERROR|UNHEALTHY|CRITICAL|BLOCKED/.test(value)) return "failed"; if (/WAIT|WARN|PENDING|IN_PROGRESS|APPROVAL/.test(value)) return "warning"; if (/HEALTHY|SUCCESS|CONNECTED|CORRELATED|RESOLVED/.test(value)) return "healthy"; return "muted"; }

async function liveToolSummary(id) {
  try { return await getLiveIntegration(id); }
  catch { return { success: false, id, error: { message: "Live tool read failed" } }; }
}

async function buildCommandCenter() {
  const [podsResult, deploymentsResult, servicesResult, endpointsResult] = await Promise.all([
    kubectlJson(["get", "pods", "-A", "-o", "json"]), kubectlJson(["get", "deployments", "-A", "-o", "json"]),
    kubectlJson(["get", "services", "-A", "-o", "json"]), kubectlJson(["get", "endpoints", "-A", "-o", "json"])
  ]);
  const kubernetesAvailable = [podsResult, deploymentsResult, servicesResult].some(item => item.available);
  const pods = podsResult.data.items || []; const deployments = deploymentsResult.data.items || []; const services = servicesResult.data.items || []; const endpoints = endpointsResult.data.items || [];
  const endpointIndex = new Map(endpoints.map(item => [`${item.metadata?.namespace}/${item.metadata?.name}`, item]));
  const currentIssues = [];
  for (const pod of pods) if (!podHealthy(pod)) currentIssues.push({ kind: "Pod", name: text(pod.metadata?.name, "pod"), namespace: text(pod.metadata?.namespace, "default"), reason: containerIssue(pod) });
  for (const deployment of deployments) if (!deploymentHealthy(deployment)) currentIssues.push({ kind: "Deployment", name: text(deployment.metadata?.name, "deployment"), namespace: text(deployment.metadata?.namespace, "default"), reason: `Unavailable replicas: ${Number(deployment.status?.availableReplicas || 0)}/${Number(deployment.spec?.replicas ?? 1)}` });
  for (const service of services) {
    if (["ExternalName"].includes(text(service.spec?.type)) || text(service.metadata?.name) === "kubernetes") continue;
    const endpoint = endpointIndex.get(`${service.metadata?.namespace}/${service.metadata?.name}`);
    if (endpointsResult.available && (!endpoint || !endpointHealthy(endpoint))) currentIssues.push({ kind: "Service", name: text(service.metadata?.name, "service"), namespace: text(service.metadata?.namespace, "default"), reason: "No healthy service endpoint was found" });
  }

  const enterpriseRecords = safeJsonFile("data/enterprise-incidents.json", []);
  const enterpriseIncidents = Array.isArray(enterpriseRecords) ? enterpriseRecords.map(enterpriseIncident) : [];
  const audits = readAuditRecords();
  const fallback = [...currentIssues.map(currentIssueIncident), ...audits.map(auditIncident)];
  const incidents = [...enterpriseIncidents, ...fallback].sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0)).slice(0, 30);
  const closed = new Set(["RESOLVED", "ROLLED_BACK", "ESCALATED", "VALIDATION_FAILED", "EXECUTION_FAILED"]);
  const openIncidents = incidents.filter(item => !closed.has(item.status));
  const rank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, INFO: 1 };
  const activeIncident = [...openIncidents].sort((a, b) => (rank[b.severity] || 0) - (rank[a.severity] || 0) || Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0))[0] || incidents[0] || null;

  const mappingsPayload = safeReadServiceMappings(); const mappings = mappingsPayload.mappings || [];
  const selectedMapping = mappings.find(item => activeIncident && [item.id, item.service].some(value => String(value || "").toLowerCase() === String(activeIncident.service || "").toLowerCase())) || mappings[0] || null;
  const integrations = integrationInventory(kubernetesAvailable); const integrationById = Object.fromEntries(integrations.map(item => [item.id, item]));
  const pipelineProvider = selectedMapping?.pipelineProvider || "Pipeline";
  const pipelineId = /harness/i.test(pipelineProvider) ? "harness" : "jenkins";
  const liveIds = [integrationById["github-enterprise"]?.configured && "github-enterprise", integrationById[pipelineId]?.configured && pipelineId].filter(Boolean);
  const liveResults = Object.fromEntries((await Promise.all(liveIds.map(async id => [id, await liveToolSummary(id)]))).map(item => item));
  for (const [id, result] of Object.entries(liveResults)) {
    const target = integrationById[id]; if (!target) continue;
    target.status = result.success ? "CONNECTED" : "ERROR"; target.label = result.success ? "Live API connected" : result.error?.message || "Live API error"; target.live = result;
  }

  const trace = activeIncident?.releaseTrace;
  const stateByTool = Object.fromEntries((trace?.toolStates || []).map(item => [item.tool, item]));
  const pipelineTool = /harness/i.test(pipelineProvider) ? "HARNESS" : "JENKINS";
  const githubState = stateByTool.GITHUB_ENTERPRISE?.status || integrationById["github-enterprise"]?.status || "NOT_CONFIGURED";
  const pipelineState = stateByTool[pipelineTool]?.status || integrationById[pipelineId]?.status || "NOT_CONFIGURED";
  const k8sState = stateByTool.KUBERNETES?.status || (kubernetesAvailable ? currentIssues.length ? "WARNING" : "HEALTHY" : "UNAVAILABLE");
  const artifactIdentity = trace?.imageDigests?.[0] || trace?.images?.[0] || selectedMapping?.artifact || "No correlated artifact";
  const flow = [
    stage("github", "GitHub Enterprise", githubState, trace?.commitShas?.[0] ? `Commit ${trace.commitShas[0].slice(0, 12)}` : selectedMapping?.repository || "Not Configured", activeIncident?.primaryFailingTool === "GITHUB_ENTERPRISE" ? "Primary failing tool" : integrationById["github-enterprise"]?.label, tone(githubState), stateByTool.GITHUB_ENTERPRISE?.evidenceIds),
    stage("pipeline", pipelineProvider, pipelineState, trace?.buildNumbers?.[0] ? `Build #${trace.buildNumbers[0]}` : trace?.executionIds?.[0] || selectedMapping?.pipeline || "Not Configured", activeIncident?.primaryFailingTool === pipelineTool ? "Primary failing tool" : integrationById[pipelineId]?.label, tone(pipelineState), stateByTool[pipelineTool]?.evidenceIds),
    stage("artifact", selectedMapping?.artifactProvider || "Artifact", trace?.releaseId ? "CORRELATED" : selectedMapping?.artifact === "Not Configured" ? "NOT_CONFIGURED" : "MAPPED", artifactIdentity, trace?.complete ? "Release chain correlated" : trace?.missingLinks?.length ? `Missing: ${trace.missingLinks.join(", ")}` : "No incident trace", tone(trace?.releaseId ? "CORRELATED" : "MUTED")),
    stage("kubernetes", "Kubernetes", k8sState, selectedMapping?.kubernetes?.deployment || activeIncident?.resourceName || "No target", activeIncident?.symptomTool === "KUBERNETES" ? "Runtime symptom observed here" : kubernetesAvailable ? `${currentIssues.length} live finding(s)` : "Unavailable", tone(k8sState), stateByTool.KUBERNETES?.evidenceIds),
    stage("governance", "Approval & Validation", activeIncident?.status || "NO_INCIDENT", activeIncident?.governance?.status || "No governed plan", activeIncident?.approval?.approvedBy ? `Approved by ${activeIncident.approval.approvedBy}` : activeIncident?.status === "WAITING_FOR_APPROVAL" ? "Awaiting maker-checker approval" : "Incident lifecycle", tone(activeIncident?.status))
  ];

  const pipelineRuns = liveResults[pipelineId]?.sections?.flatMap(section => section.items || []).length ?? null;
  const healed24h = enterpriseIncidents.filter(item => item.status === "RESOLVED" && Date.parse(item.updatedAt || 0) >= Date.now() - 86400000).length;
  const healthyDeployments = deployments.filter(deploymentHealthy).length; const healthyEndpoints = endpointsResult.available ? endpoints.filter(endpointHealthy).length : null;
  const summary = [
    metric("open-incidents", "Open Incidents", incidents.length ? openIncidents.length : null, openIncidents.filter(item => item.severity === "CRITICAL").length ? `${openIncidents.filter(item => item.severity === "CRITICAL").length} Critical` : "No critical incidents", openIncidents.length ? "bad" : "good"),
    metric("healthy-services", "Healthy Services", healthyEndpoints ?? (kubernetesAvailable ? healthyDeployments : null), endpointsResult.available ? `${services.length} services checked` : kubernetesAvailable ? `${healthyDeployments}/${deployments.length} deployments ready` : "No Live Data", "good"),
    metric("k8s-workloads", "K8S Workloads", kubernetesAvailable ? pods.length + deployments.length : null, kubernetesAvailable ? `${pods.filter(podHealthy).length}/${pods.length} pods healthy` : "No Live Data", "info"),
    metric("pipeline-runs", "Pipeline Runs", pipelineRuns, pipelineRuns == null ? "Live connector not configured" : `Read from ${pipelineProvider} API`, "purple"),
    metric("auto-healed", "Healed & Validated (24h)", enterpriseIncidents.length ? healed24h : null, enterpriseIncidents.length ? "From unified enterprise incident history" : "No enterprise incident history", "good"),
    metric("correlation", "Release Correlation", trace ? `${Math.round((trace.confidence || 0) * 100)}%` : null, trace?.complete ? "Commit → pipeline → image → Kubernetes linked" : trace?.missingLinks?.join(", ") || "No active trace", trace?.complete ? "good" : "warning")
  ];
  const plannedSteps = enterpriseRecords.find(item => item.incidentId === activeIncident?.id)?.remediation?.steps || [];
  const recommendations = plannedSteps.slice(0, 4).map(item => ({ id: item.id, title: item.title, description: item.rationale, status: activeIncident?.governance?.steps?.find(step => step.stepId === item.id)?.status || item.executionMode, action: item.connector, tone: item.riskTier >= 3 ? "red" : item.riskTier === 2 ? "amber" : "blue" }));
  if (!recommendations.length) recommendations.push({ id: "analyze", title: "Analyze Cross-Tool Evidence", description: activeIncident ? `Run unified analysis for ${activeIncident.service}.` : "No active incident requires remediation.", status: activeIncident ? "REVIEW" : "NO_ACTIVE_INCIDENT", action: "Open AI Healing", tone: "blue" });

  return {
    success: true, generatedAt: new Date().toISOString(), source: "Unified enterprise incidents + live GitHub/Jenkins/Harness/Kubernetes APIs + governed audit history", autoRefreshDefault: false,
    filters: { projects: [...new Set(mappings.map(item => item.project).filter(value => value && value !== "Not Configured"))], environments: [...new Set(mappings.map(item => item.environment).filter(value => value && value !== "NOT CONFIGURED"))] },
    summary, flow, activeIncident, incidents: incidents.slice(0, 8), recommendations, integrations, serviceMapping: selectedMapping,
    diagnostics: { kubernetesAvailable, kubernetesError: kubernetesAvailable ? null : podsResult.error || deploymentsResult.error, serviceMappingsAvailable: mappingsPayload.success, auditRecords: audits.length, enterpriseIncidentRecords: enterpriseIncidents.length, liveToolsRead: Object.keys(liveResults) }
  };
}

module.exports = { buildCommandCenter };
