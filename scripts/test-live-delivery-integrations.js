"use strict";

const assert = require("assert");
const http = require("http");
const { applyIntegrationEnvAliases } = require("../integrations/integrationEnv");
const { getLiveIntegration } = require("../integrations/liveDeliveryIntegrationService");

function json(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function main() {
  const expectedBasic = `Basic ${Buffer.from("jenkins-user:jenkins-token").toString("base64")}`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");

    if (url.pathname.startsWith("/github/")) {
      assert.strictEqual(req.headers.authorization, "Bearer github-token");
      if (url.pathname === "/github/user") return json(res, 200, { login: "ravi" });
      if (url.pathname === "/github/repos/org/repo") return json(res, 200, { default_branch: "main", visibility: "private", open_issues_count: 2 });
      if (url.pathname.endsWith("/commits")) return json(res, 200, [{ sha: "123456789", commit: { message: "Fix deployment", committer: { date: "2026-07-12T10:00:00Z" }, author: { name: "Ravi" } }, html_url: "https://example.test/commit/123" }]);
      if (url.pathname.endsWith("/pulls")) return json(res, 200, [{ number: 11, title: "Fix rollout", state: "open", draft: false, user: { login: "ravi" }, updated_at: "2026-07-12T10:01:00Z", html_url: "https://example.test/pr/11" }]);
      if (url.pathname.endsWith("/actions/runs")) return json(res, 200, { workflow_runs: [{ name: "CI", conclusion: "success", head_branch: "main", updated_at: "2026-07-12T10:02:00Z", html_url: "https://example.test/run/1" }] });
    }

    if (url.pathname.startsWith("/jenkins/")) {
      assert.strictEqual(req.headers.authorization, expectedBasic);
      if (url.pathname === "/jenkins/api/json") return json(res, 200, { nodeName: "built-in", mode: "NORMAL", numExecutors: 2, quietingDown: false, jobs: [{ name: "payment-api-build" }] });
      if (url.pathname === "/jenkins/job/payment-api-build/api/json") return json(res, 200, { name: "payment-api-build", buildable: true, inQueue: false, lastBuild: { number: 42, result: "SUCCESS", timestamp: 1783850400000, url: "https://jenkins.example/job/payment-api-build/42/" } });
    }

    if (url.pathname.startsWith("/harness/")) {
      assert.strictEqual(req.headers["x-api-key"], "harness-key");
      assert.strictEqual(url.searchParams.get("accountIdentifier"), "account");
      assert.strictEqual(url.searchParams.get("orgIdentifier"), "org");
      assert.strictEqual(url.searchParams.get("projectIdentifier"), "project");
      if (url.pathname.endsWith("/pipelines/list")) return json(res, 200, { data: { content: [{ name: "Payment Pipeline", identifier: "payment_pipeline", lastUpdatedAt: 1783850400000 }] } });
      if (url.pathname.endsWith("/executions/list")) return json(res, 200, { data: { content: [{ pipelineName: "Payment Pipeline", pipelineIdentifier: "payment_pipeline", status: "SUCCESS", planExecutionId: "exec-1", startTs: 1783850400000 }] } });
    }

    return json(res, 404, { message: "not found" });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const keys = [
    "GITHUB_API_URL", "GITHUB_TOKEN", "GITHUB_DEFAULT_REPO", "GHE_API_BASE", "GHE_TOKEN", "GHE_OWNER", "GHE_REPO",
    "JENKINS_URL", "JENKINS_API_TOKEN", "JENKINS_DEFAULT_JOB", "JENKINS_BASE_URL", "JENKINS_TOKEN", "JENKINS_USER", "JENKINS_JOBS",
    "HARNESS_URL", "HARNESS_API_KEY", "HARNESS_ACCOUNT_ID", "HARNESS_ORG_ID", "HARNESS_PROJECT_ID", "HARNESS_PIPELINES"
  ];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));

  try {
    keys.forEach(key => delete process.env[key]);
    process.env.GHE_API_BASE = `http://127.0.0.1:${port}/github`;
    process.env.GHE_TOKEN = "github-token";
    process.env.GHE_OWNER = "org";
    process.env.GHE_REPO = "repo";
    process.env.JENKINS_BASE_URL = `http://127.0.0.1:${port}/jenkins`;
    process.env.JENKINS_TOKEN = "jenkins-token";
    process.env.JENKINS_USER = "jenkins-user";
    process.env.JENKINS_JOBS = "payment-api-build";
    process.env.HARNESS_URL = `http://127.0.0.1:${port}/harness`;
    process.env.HARNESS_API_KEY = "harness-key";
    process.env.HARNESS_ACCOUNT_ID = "account";
    process.env.HARNESS_ORG_ID = "org";
    process.env.HARNESS_PROJECT_ID = "project";
    process.env.HARNESS_PIPELINES = "payment_pipeline";

    const aliases = applyIntegrationEnvAliases();
    assert(aliases.changes.some(item => item.target === "GITHUB_API_URL"));
    assert.strictEqual(process.env.GITHUB_DEFAULT_REPO, "org/repo");
    assert.strictEqual(process.env.JENKINS_URL, process.env.JENKINS_BASE_URL);
    assert.strictEqual(process.env.JENKINS_API_TOKEN, "jenkins-token");

    const github = await getLiveIntegration("github");
    assert.strictEqual(github.success, true);
    assert.strictEqual(github.summary.recentCommits, 1);
    assert.strictEqual(github.summary.recentPullRequests, 1);
    assert.strictEqual(github.summary.recentWorkflowRuns, 1);

    const jenkins = await getLiveIntegration("jenkins");
    assert.strictEqual(jenkins.success, true);
    assert.strictEqual(jenkins.summary.jobsRead, 1);
    assert.strictEqual(jenkins.sections[0].items[0].status, "SUCCESS");

    const harness = await getLiveIntegration("harness");
    assert.strictEqual(harness.success, true);
    assert.strictEqual(harness.summary.pipelinesRead, 1);
    assert.strictEqual(harness.summary.executionsRead, 1);

    console.log("Live delivery integration test passed: aliases, GitHub Bearer auth, Jenkins Basic auth, Harness x-api-key auth, and read-only UI payloads are valid.");
  } finally {
    await new Promise(resolve => server.close(resolve));
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
