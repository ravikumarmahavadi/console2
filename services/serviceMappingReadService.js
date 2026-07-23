"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_FILE = path.join(__dirname, "..", "config", "service-mappings.json");

function asText(value) {
  return String(value ?? "").trim();
}

function firstValue(...values) {
  return values.map(asText).find(Boolean) || "";
}

function humanize(value) {
  return asText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

function inferEnvironment(config = {}) {
  const explicit = firstValue(config.environment, config.env);
  if (explicit) return explicit.toUpperCase();
  const namespace = asText(config?.kubernetes?.namespace).toLowerCase();
  const matches = [
    [/(^|[-_])prod(uction)?($|[-_])/, "PROD"],
    [/(^|[-_])pre(-?prod)?($|[-_])/, "PRE"],
    [/(^|[-_])uat($|[-_])/, "UAT"],
    [/(^|[-_])int(egration)?($|[-_])/, "INT"],
    [/(^|[-_])dev(elopment)?($|[-_])/, "DEV"],
    [/(^|[-_])test($|[-_])/, "TEST"]
  ];
  return matches.find(([pattern]) => pattern.test(namespace))?.[1] || "NOT CONFIGURED";
}

function inferProject(config = {}) {
  const explicit = firstValue(config.project, config.projectName);
  if (explicit) return explicit;
  const namespace = asText(config?.kubernetes?.namespace);
  const match = namespace.match(/^(project\s*\d+|project\d+)/i);
  if (!match) return "Not Configured";
  return match[1].replace(/project\s*/i, "Project ");
}

function stage(id, label, provider, target, required = false) {
  const configured = Boolean(asText(target));
  return {
    id,
    label,
    provider: provider || "Not Configured",
    target: configured ? asText(target) : "Not Configured",
    configured,
    required,
    status: configured ? "CONFIGURED" : (required ? "MISSING" : "NOT_CONFIGURED")
  };
}

function normalizeMapping(serviceId, config = {}) {
  const kubernetes = config.kubernetes || {};
  const repository = firstValue(config?.github?.repo, config?.ghe?.repo, config?.gitlab?.repo);

  let pipelineProvider = "Not Configured";
  let pipelineTarget = "";
  const requestedPipelineProvider = firstValue(config.pipelineProvider, config.pipeline?.provider).toUpperCase();
  if (requestedPipelineProvider === "HARNESS" && firstValue(config?.harness?.pipeline, config?.harness?.service)) {
    pipelineProvider = "Harness";
    pipelineTarget = firstValue(config.harness.pipeline, config.harness.service);
  } else if (requestedPipelineProvider === "JENKINS" && firstValue(config?.jenkins?.job)) {
    pipelineProvider = "Jenkins";
    pipelineTarget = firstValue(config.jenkins.job);
  } else if (firstValue(config?.jenkins?.job)) {
    pipelineProvider = "Jenkins";
    pipelineTarget = firstValue(config.jenkins.job);
  } else if (firstValue(config?.harness?.pipeline, config?.harness?.service)) {
    pipelineProvider = "Harness";
    pipelineTarget = firstValue(config.harness.pipeline, config.harness.service);
  }

  let artifactProvider = "Not Configured";
  let artifactTarget = "";
  if (firstValue(config?.artifactory?.repository, config?.artifactory?.artifact)) {
    artifactProvider = "Artifactory";
    artifactTarget = firstValue(config.artifactory.repository, config.artifactory.artifact);
  } else if (firstValue(config?.nexus?.repository, config?.nexus?.artifact, config?.nexusIq?.applicationId)) {
    artifactProvider = firstValue(config?.nexus?.repository, config?.nexus?.artifact) ? "Nexus" : "Nexus IQ";
    artifactTarget = firstValue(config?.nexus?.repository, config?.nexus?.artifact, config?.nexusIq?.applicationId);
  } else if (firstValue(config?.image?.name, config?.artifact?.name)) {
    artifactProvider = "Container Image";
    artifactTarget = firstValue(config?.image?.name, config?.artifact?.name);
  }

  let monitoringProvider = "Not Configured";
  let monitoringTarget = "";
  const monitoringCandidates = [
    ["Prometheus", firstValue(config?.prometheus?.service, config?.prometheus?.job)],
    ["Dynatrace", firstValue(config?.dynatrace?.entity, config?.dynatrace?.service)],
    ["Splunk", firstValue(config?.splunk?.index, config?.splunk?.source)],
    ["Grafana", firstValue(config?.grafana?.dashboard, config?.grafana?.folder)]
  ];
  const monitoring = monitoringCandidates.find(([, target]) => Boolean(target));
  if (monitoring) [monitoringProvider, monitoringTarget] = monitoring;

  let incidentProvider = "Not Configured";
  let incidentTarget = "";
  if (firstValue(config?.serviceNow?.ci, config?.servicenow?.ci)) {
    incidentProvider = "ServiceNow";
    incidentTarget = firstValue(config?.serviceNow?.ci, config?.servicenow?.ci);
  } else if (firstValue(config?.jira?.project, config?.jira?.projectKey)) {
    incidentProvider = "JIRA";
    incidentTarget = firstValue(config?.jira?.project, config?.jira?.projectKey);
  }

  const knowledgeTarget = firstValue(config?.confluence?.runbook, config?.confluence?.space, config?.confluence?.spaceKey);

  const stages = [
    stage("business", "Business Service", "K8SAI", firstValue(config.displayName, serviceId), true),
    stage("repository", "Repository", repository ? "GitHub" : "Not Configured", repository, true),
    stage("pipeline", "Pipeline", pipelineProvider, pipelineTarget, true),
    stage("artifact", "Artifact", artifactProvider, artifactTarget, false),
    stage("namespace", "K8S Namespace", "Kubernetes", firstValue(kubernetes.namespace), true),
    stage("deployment", "Deployment", "Kubernetes", firstValue(kubernetes.deployment), true),
    stage("monitoring", "Monitoring", monitoringProvider, monitoringTarget, false),
    stage("incident", "Incident", incidentProvider, incidentTarget, false),
    stage("knowledge", "Knowledge", knowledgeTarget ? "Confluence" : "Not Configured", knowledgeTarget, false)
  ];

  const requiredMissing = stages.filter(item => item.required && !item.configured);
  const optionalMissing = stages.filter(item => !item.required && !item.configured);
  const configuredCount = stages.filter(item => item.configured).length;
  const completionPercent = Math.round((configuredCount / stages.length) * 100);
  const status = requiredMissing.length ? "ERROR" : (optionalMissing.length ? "WARNING" : "HEALTHY");

  return {
    id: serviceId,
    service: firstValue(config.displayName, humanize(serviceId)),
    owner: firstValue(config.owner, "Not Configured"),
    project: inferProject(config),
    environment: inferEnvironment(config),
    aliases: Array.isArray(config.aliases) ? config.aliases.map(asText).filter(Boolean) : [],
    repository: repository || "Not Configured",
    pipeline: pipelineTarget || "Not Configured",
    pipelineProvider,
    artifact: artifactTarget || "Not Configured",
    artifactProvider,
    kubernetes: {
      cluster: firstValue(kubernetes.cluster, "Not Configured"),
      namespace: firstValue(kubernetes.namespace, "Not Configured"),
      deployment: firstValue(kubernetes.deployment, "Not Configured"),
      service: firstValue(kubernetes.service, "Not Configured")
    },
    monitoring: { provider: monitoringProvider, target: monitoringTarget || "Not Configured" },
    incident: { provider: incidentProvider, target: incidentTarget || "Not Configured" },
    knowledge: { provider: knowledgeTarget ? "Confluence" : "Not Configured", target: knowledgeTarget || "Not Configured" },
    dependencies: Array.isArray(config.dependencies) ? config.dependencies.map(asText).filter(Boolean) : [],
    criticality: firstValue(config.criticality, "Not Configured"),
    status,
    completionPercent,
    issues: [
      ...requiredMissing.map(item => `${item.label} is required but not configured.`),
      ...optionalMissing.map(item => `${item.label} is not configured.`)
    ],
    stages
  };
}

function readServiceMappings(filePath = DEFAULT_FILE) {
  const stat = fs.statSync(filePath);
  const payload = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const mappings = Object.entries(payload.services || {}).map(([serviceId, config]) => normalizeMapping(serviceId, config));
  const summary = mappings.reduce((result, mapping) => {
    result.total += 1;
    if (mapping.status === "HEALTHY") result.healthy += 1;
    if (mapping.status === "WARNING") result.warnings += 1;
    if (mapping.status === "ERROR") result.errors += 1;
    return result;
  }, { total: 0, healthy: 0, warnings: 0, errors: 0 });

  return {
    success: true,
    readOnly: true,
    generatedAt: new Date().toISOString(),
    source: path.relative(path.join(__dirname, ".."), filePath).replace(/\\/g, "/"),
    lastUpdated: stat.mtime.toISOString(),
    summary,
    environments: [...new Set(mappings.map(item => item.environment))].sort(),
    mappings
  };
}

function safeReadServiceMappings(filePath = DEFAULT_FILE) {
  try {
    return readServiceMappings(filePath);
  } catch (error) {
    return {
      success: false,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      source: path.relative(path.join(__dirname, ".."), filePath).replace(/\\/g, "/"),
      summary: { total: 0, healthy: 0, warnings: 0, errors: 0 },
      environments: [],
      mappings: [],
      error: "Service mapping configuration is unavailable or invalid."
    };
  }
}

module.exports = {
  normalizeMapping,
  readServiceMappings,
  safeReadServiceMappings
};
