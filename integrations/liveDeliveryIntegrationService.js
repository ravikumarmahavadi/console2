"use strict";

const axios = require("axios");
const fs = require("fs");
const path = require("path");
const { firstConfigured, firstCsvValue, isConfiguredValue } = require("./integrationEnv");

const SUPPORTED = new Set(["github", "github-enterprise", "jenkins", "harness"]);
const DEFAULT_TIMEOUT_MS = 12000;

function cleanBaseUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function safeIso(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  const date = Number.isFinite(numeric) && numeric > 0
    ? new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function splitCsv(value) {
  return String(value || "").split(",").map(item => item.trim()).filter(Boolean);
}

function loadMappings() {
  try {
    const file = path.join(__dirname, "..", "config", "service-mappings.json");
    return JSON.parse(fs.readFileSync(file, "utf8")).services || {};
  } catch {
    return {};
  }
}

function mappedValues(kind, field) {
  return [...new Set(Object.values(loadMappings())
    .map(item => item?.[kind]?.[field])
    .filter(Boolean)
    .map(String))];
}

function resolveGithubRepo() {
  const direct = firstConfigured("GITHUB_DEFAULT_REPO");
  if (direct) return direct;
  const owner = firstConfigured("GHE_OWNER", "GITHUB_OWNER");
  const repo = firstConfigured("GHE_REPO", "GITHUB_REPO");
  if (repo.includes("/")) return repo;
  if (owner && repo) return `${owner}/${repo}`;
  return mappedValues("github", "repo")[0] || "";
}

function resolveJenkinsJobs() {
  const configured = [
    ...splitCsv(firstConfigured("JENKINS_JOBS")),
    firstConfigured("JENKINS_DEFAULT_JOB"),
    ...mappedValues("jenkins", "job")
  ].filter(Boolean);
  return [...new Set(configured)];
}

function resolveHarnessPipelines() {
  const configured = [
    ...splitCsv(firstConfigured("HARNESS_PIPELINES")),
    firstConfigured("HARNESS_DEFAULT_PIPELINE"),
    ...mappedValues("harness", "pipeline")
  ].filter(Boolean);
  return [...new Set(configured)];
}

function integrationConfiguration(id) {
  if (id === "github" || id === "github-enterprise") {
    return {
      id,
      name: id === "github-enterprise" ? "GitHub Enterprise" : "GitHub",
      baseUrl: cleanBaseUrl(firstConfigured(id === "github-enterprise" ? "GHE_BASE_URL" : "GITHUB_API_URL", "GHE_API_BASE", "GHE_BASE_URL", "GITHUB_ENTERPRISE_URL")),
      token: firstConfigured(id === "github-enterprise" ? "GHE_TOKEN" : "GITHUB_TOKEN", "GHE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"),
      repository: resolveGithubRepo()
    };
  }
  if (id === "jenkins") {
    return {
      id,
      name: "Jenkins",
      baseUrl: cleanBaseUrl(firstConfigured("JENKINS_URL", "JENKINS_BASE_URL")),
      username: firstConfigured("JENKINS_USER", "JENKINS_USERNAME"),
      token: firstConfigured("JENKINS_API_TOKEN", "JENKINS_TOKEN"),
      jobs: resolveJenkinsJobs()
    };
  }
  if (id === "harness") {
    return {
      id,
      name: "Harness",
      baseUrl: cleanBaseUrl(firstConfigured("HARNESS_URL", "HARNESS_BASE_URL", "HARNESS_API_BASE_URL") || "https://app.harness.io"),
      token: firstConfigured("HARNESS_API_KEY", "HARNESS_TOKEN"),
      accountId: firstConfigured("HARNESS_ACCOUNT_ID"),
      orgId: firstConfigured("HARNESS_ORG_ID"),
      projectId: firstConfigured("HARNESS_PROJECT_ID"),
      pipelines: resolveHarnessPipelines()
    };
  }
  return { id, name: id, unsupported: true };
}

function missingConfiguration(config) {
  if (config.unsupported) return ["Live reader is not implemented for this connector"];
  if (config.id === "github" || config.id === "github-enterprise") {
    return [!isConfiguredValue(config.baseUrl) && "API URL", !isConfiguredValue(config.token) && "Access token", !isConfiguredValue(config.repository) && "Repository"].filter(Boolean);
  }
  if (config.id === "jenkins") {
    return [!isConfiguredValue(config.baseUrl) && "Jenkins URL", !isConfiguredValue(config.username) && "Jenkins user", !isConfiguredValue(config.token) && "API token"].filter(Boolean);
  }
  if (config.id === "harness") {
    return [!isConfiguredValue(config.baseUrl) && "Harness URL", !isConfiguredValue(config.token) && "API key", !isConfiguredValue(config.accountId) && "Account ID", !isConfiguredValue(config.orgId) && "Organisation ID", !isConfiguredValue(config.projectId) && "Project ID"].filter(Boolean);
  }
  return [];
}

function safeError(error) {
  const status = Number(error?.response?.status || 0);
  const code = String(error?.code || "");
  if (status === 401) return { status, code: "AUTHENTICATION_FAILED", message: "Authentication failed. Verify the configured user/token or API key." };
  if (status === 403) return { status, code: "INSUFFICIENT_PERMISSIONS", message: "The connection succeeded, but the credential does not have permission for this API." };
  if (status === 404) return { status, code: "RESOURCE_NOT_FOUND", message: "The configured repository, job, pipeline, or API path was not found." };
  if (status === 429) return { status, code: "RATE_LIMITED", message: "The external API rate limit was reached. Try again later." };
  if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(code)) return { status, code: "CONNECTION_FAILED", message: "The external API host could not be reached from K8SCONSOLE." };
  if (["ETIMEDOUT", "ECONNABORTED"].includes(code)) return { status, code: "TIMEOUT", message: "The external API request timed out." };
  return { status, code: "API_REQUEST_FAILED", message: status ? `External API request failed with HTTP ${status}.` : "External API request failed." };
}

async function request(config) {
  const timeout = Number(process.env.LIVE_INTEGRATION_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  return axios({
    timeout,
    validateStatus: status => status >= 200 && status < 300,
    maxContentLength: 2 * 1024 * 1024,
    maxBodyLength: 2 * 1024 * 1024,
    ...config
  });
}

function githubHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": process.env.GITHUB_API_VERSION || "2022-11-28",
    "User-Agent": "K8SCONSOLE"
  };
}

function encodeRepo(repo) {
  return String(repo || "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

async function readGithub(config) {
  const headers = githubHeaders(config.token);
  const repositoryPath = encodeRepo(config.repository);
  const base = config.baseUrl;
  const requests = {
    user: request({ method: "GET", url: `${base}/user`, headers }),
    repository: request({ method: "GET", url: `${base}/repos/${repositoryPath}`, headers }),
    commits: request({ method: "GET", url: `${base}/repos/${repositoryPath}/commits`, headers, params: { per_page: 10 } }),
    pulls: request({ method: "GET", url: `${base}/repos/${repositoryPath}/pulls`, headers, params: { state: "all", per_page: 10, sort: "updated", direction: "desc" } }),
    workflows: request({ method: "GET", url: `${base}/repos/${repositoryPath}/actions/runs`, headers, params: { per_page: 10 } })
  };
  const entries = await Promise.all(Object.entries(requests).map(async ([key, promise]) => {
    try { return [key, { ok: true, data: (await promise).data }]; }
    catch (error) { return [key, { ok: false, error: safeError(error) }]; }
  }));
  const data = Object.fromEntries(entries);
  if (!data.user.ok) throw Object.assign(new Error(data.user.error.message), { safe: data.user.error });

  const repo = data.repository.data || {};
  const commits = Array.isArray(data.commits.data) ? data.commits.data : [];
  const pulls = Array.isArray(data.pulls.data) ? data.pulls.data : [];
  const workflows = Array.isArray(data.workflows.data?.workflow_runs) ? data.workflows.data.workflow_runs : [];
  return {
    connection: { status: "CONNECTED", message: "GitHub authentication and repository access succeeded.", identity: data.user.data?.login || "Authenticated user" },
    summary: {
      repository: config.repository,
      defaultBranch: repo.default_branch || null,
      visibility: repo.visibility || (repo.private ? "private" : "public"),
      openIssues: repo.open_issues_count ?? null,
      recentCommits: commits.length,
      recentPullRequests: pulls.length,
      recentWorkflowRuns: workflows.length
    },
    sections: [
      { title: "Recent Commits", items: commits.map(item => ({ title: String(item.commit?.message || "Commit").split("\n")[0], status: "COMMIT", subtitle: item.sha?.slice(0, 8) || "", timestamp: item.commit?.committer?.date || item.commit?.author?.date || null, meta: item.commit?.author?.name || item.author?.login || "", url: item.html_url || null })) },
      { title: "Pull Requests", items: pulls.map(item => ({ title: item.title || `PR #${item.number}`, status: String(item.state || "unknown").toUpperCase(), subtitle: `#${item.number}${item.draft ? " · Draft" : ""}`, timestamp: item.updated_at || item.created_at || null, meta: item.user?.login || "", url: item.html_url || null })) },
      { title: "Workflow Runs", items: workflows.map(item => ({ title: item.name || item.display_title || "Workflow", status: String(item.conclusion || item.status || "unknown").toUpperCase(), subtitle: item.head_branch || "", timestamp: item.updated_at || item.created_at || null, meta: item.event || "", url: item.html_url || null })) }
    ],
    warnings: Object.entries(data).filter(([, value]) => !value.ok).map(([key, value]) => `${key}: ${value.error.message}`)
  };
}

function encodeJenkinsJobPath(job) {
  const parts = String(job || "").split("/").map(item => item.trim()).filter(Boolean);
  return parts.map(part => `job/${encodeURIComponent(part)}`).join("/");
}

function jenkinsAuth(config) {
  return { username: config.username, password: config.token };
}

async function readJenkins(config) {
  const base = config.baseUrl;
  const rootResponse = await request({
    method: "GET",
    url: `${base}/api/json`,
    auth: jenkinsAuth(config),
    params: { tree: "nodeName,mode,numExecutors,quietingDown,jobs[name,url,color,lastBuild[number,url,result,timestamp,building,duration]]" }
  });
  const root = rootResponse.data || {};
  const configuredJobs = config.jobs.length ? config.jobs : (root.jobs || []).slice(0, 10).map(item => item.name).filter(Boolean);
  const jobResults = await Promise.all(configuredJobs.slice(0, 20).map(async job => {
    try {
      const response = await request({
        method: "GET",
        url: `${base}/${encodeJenkinsJobPath(job)}/api/json`,
        auth: jenkinsAuth(config),
        params: { tree: "name,url,color,buildable,inQueue,lastBuild[number,url,result,timestamp,building,duration,estimatedDuration,description,actions[causes[shortDescription,userName]]]" }
      });
      return { ok: true, job, data: response.data || {} };
    } catch (error) {
      return { ok: false, job, error: safeError(error) };
    }
  }));
  const jobs = jobResults.filter(item => item.ok).map(({ job, data }) => {
    const build = data.lastBuild || {};
    return {
      title: data.name || job,
      status: String(build.result || (build.building ? "RUNNING" : data.color || "UNKNOWN")).toUpperCase(),
      subtitle: build.number ? `Build #${build.number}` : "No build available",
      timestamp: safeIso(build.timestamp),
      meta: data.inQueue ? "Queued" : (data.buildable === false ? "Not buildable" : ""),
      url: build.url || data.url || null
    };
  });
  return {
    connection: { status: "CONNECTED", message: "Jenkins Basic authentication and Remote API access succeeded.", identity: config.username },
    summary: {
      node: root.nodeName || "Jenkins",
      mode: root.mode || null,
      executors: root.numExecutors ?? null,
      quietingDown: Boolean(root.quietingDown),
      configuredJobs: configuredJobs.length,
      jobsRead: jobs.length
    },
    sections: [{ title: "Jobs and Latest Builds", items: jobs }],
    warnings: jobResults.filter(item => !item.ok).map(item => `${item.job}: ${item.error.message}`)
  };
}

function harnessHeaders(token) {
  return { "x-api-key": token, Accept: "application/json", "User-Agent": "K8SCONSOLE" };
}

function harnessPathCandidates(base, configuredPath, defaults) {
  if (configuredPath) return [`${base}${configuredPath.startsWith("/") ? configuredPath : `/${configuredPath}`}`];
  return defaults.map(item => `${base}${item}`);
}

async function firstSuccessfulGet(urls, options) {
  let lastError;
  for (const url of urls) {
    try { return await request({ method: "GET", url, ...options }); }
    catch (error) {
      lastError = error;
      const status = Number(error?.response?.status || 0);
      if (![404, 405].includes(status)) throw error;
    }
  }
  throw lastError || new Error("No API path succeeded");
}

function extractArray(data, candidates) {
  for (const candidate of candidates) {
    const value = candidate.split(".").reduce((object, key) => object?.[key], data);
    if (Array.isArray(value)) return value;
  }
  return Array.isArray(data) ? data : [];
}

async function readHarness(config) {
  const headers = harnessHeaders(config.token);
  const params = {
    accountIdentifier: config.accountId,
    orgIdentifier: config.orgId,
    projectIdentifier: config.projectId,
    page: 0,
    size: 20
  };
  const pipelineUrls = harnessPathCandidates(config.baseUrl, process.env.HARNESS_PIPELINES_PATH, [
    "/gateway/pipeline/api/pipelines/list",
    "/pipeline/api/pipelines/list"
  ]);
  const executionUrls = harnessPathCandidates(config.baseUrl, process.env.HARNESS_EXECUTIONS_PATH, [
    "/gateway/pipeline/api/executions/list",
    "/pipeline/api/executions/list"
  ]);
  const pipelineResponse = await firstSuccessfulGet(pipelineUrls, { headers, params });
  let executionResponse = null;
  let executionWarning = null;
  try {
    executionResponse = await firstSuccessfulGet(executionUrls, { headers, params: { ...params, pageSize: 20 } });
  } catch (error) {
    executionWarning = safeError(error).message;
  }

  const pipelines = extractArray(pipelineResponse.data, ["data.content", "data.pipelines", "data", "content", "pipelines"]);
  const executions = extractArray(executionResponse?.data, ["data.content", "data.executions", "data", "content", "executions"]);
  const pipelineItems = pipelines.map(item => ({
    title: item.name || item.pipelineName || item.identifier || item.pipelineIdentifier || "Pipeline",
    status: String(item.status || "AVAILABLE").toUpperCase(),
    subtitle: item.identifier || item.pipelineIdentifier || "",
    timestamp: safeIso(item.lastUpdatedAt || item.lastUpdatedTs || item.updateTs || item.createdAt || item.createdTs),
    meta: item.description || "",
    url: null
  }));
  const executionItems = executions.map(item => ({
    title: item.pipelineName || item.name || item.pipelineIdentifier || "Pipeline execution",
    status: String(item.status || item.executionStatus || "UNKNOWN").toUpperCase(),
    subtitle: item.planExecutionId || item.executionId || "",
    timestamp: safeIso(item.startTs || item.startTime || item.createdAt),
    meta: item.triggerType || item.executionTriggerInfo?.triggerType || "",
    url: null
  }));
  return {
    connection: { status: "CONNECTED", message: "Harness API-key authentication and pipeline API access succeeded.", identity: `${config.accountId}/${config.orgId}/${config.projectId}` },
    summary: {
      account: config.accountId,
      organisation: config.orgId,
      project: config.projectId,
      configuredPipelines: config.pipelines.length,
      pipelinesRead: pipelineItems.length,
      executionsRead: executionItems.length
    },
    sections: [
      { title: "Pipelines", items: pipelineItems },
      { title: "Recent Executions", items: executionItems }
    ],
    warnings: executionWarning ? [`executions: ${executionWarning}`] : []
  };
}

async function getLiveIntegration(id) {
  const normalized = String(id || "").toLowerCase();
  if (!SUPPORTED.has(normalized)) {
    return { success: false, id: normalized, liveSupported: false, error: { code: "NOT_SUPPORTED", message: "Live API data is not enabled for this connector yet." } };
  }
  const config = integrationConfiguration(normalized);
  const missing = missingConfiguration(config);
  if (missing.length) {
    return { success: false, id: normalized, name: config.name, liveSupported: true, configured: false, missing, error: { code: "CONFIGURATION_MISSING", message: `Complete configuration: ${missing.join(", ")}.` } };
  }
  try {
    const payload = normalized === "jenkins"
      ? await readJenkins(config)
      : normalized === "harness"
        ? await readHarness(config)
        : await readGithub(config);
    return { success: true, id: normalized, name: config.name, liveSupported: true, configured: true, generatedAt: new Date().toISOString(), ...payload };
  } catch (error) {
    const safe = error.safe || safeError(error);
    return { success: false, id: normalized, name: config.name, liveSupported: true, configured: true, generatedAt: new Date().toISOString(), error: safe };
  }
}

async function validateIntegration(id) {
  const result = await getLiveIntegration(id);
  return {
    success: result.success,
    id: result.id,
    name: result.name,
    liveSupported: result.liveSupported,
    configured: result.configured,
    generatedAt: result.generatedAt || new Date().toISOString(),
    connection: result.connection || null,
    error: result.error || null,
    missing: result.missing || []
  };
}

module.exports = {
  SUPPORTED,
  getLiveIntegration,
  integrationConfiguration,
  missingConfiguration,
  validateIntegration
};
