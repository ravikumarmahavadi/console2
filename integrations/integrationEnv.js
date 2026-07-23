"use strict";

function isConfiguredValue(value) {
  const text = String(value || "").trim();
  return Boolean(text) && !/^(replace-|paste_|your-|https?:\/\/your-|<.*>)$/i.test(text);
}

function firstConfigured(...names) {
  for (const name of names) {
    if (isConfiguredValue(process.env[name])) return String(process.env[name]).trim();
  }
  return "";
}

function setAlias(target, value, source, changes) {
  if (!isConfiguredValue(value)) return;
  if (isConfiguredValue(process.env[target])) return;
  process.env[target] = String(value).trim();
  changes.push({ target, source });
}

function firstCsvValue(value) {
  return String(value || "")
    .split(",")
    .map(item => item.trim())
    .find(Boolean) || "";
}

function applyIntegrationEnvAliases() {
  const changes = [];

  setAlias("GITHUB_API_URL", firstConfigured("GHE_API_BASE", "GHE_BASE_URL", "GITHUB_ENTERPRISE_URL"), "GHE_API_BASE/GHE_BASE_URL", changes);
  setAlias("GHE_BASE_URL", firstConfigured("GHE_API_BASE", "GITHUB_API_URL", "GITHUB_ENTERPRISE_URL"), "GHE_API_BASE/GITHUB_API_URL", changes);
  setAlias("GITHUB_TOKEN", firstConfigured("GHE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"), "GHE_TOKEN", changes);

  const owner = firstConfigured("GHE_OWNER", "GITHUB_OWNER");
  const repo = firstConfigured("GHE_REPO", "GITHUB_REPO");
  const normalizedRepo = repo.includes("/") ? repo : (owner && repo ? `${owner}/${repo}` : repo);
  setAlias("GITHUB_DEFAULT_REPO", normalizedRepo, "GHE_OWNER/GHE_REPO", changes);

  setAlias("JENKINS_URL", firstConfigured("JENKINS_BASE_URL"), "JENKINS_BASE_URL", changes);
  setAlias("JENKINS_API_TOKEN", firstConfigured("JENKINS_TOKEN"), "JENKINS_TOKEN", changes);
  setAlias("JENKINS_DEFAULT_JOB", firstCsvValue(firstConfigured("JENKINS_JOBS")), "JENKINS_JOBS", changes);

  setAlias("HARNESS_URL", firstConfigured("HARNESS_BASE_URL", "HARNESS_API_BASE_URL"), "HARNESS_BASE_URL/HARNESS_API_BASE_URL", changes);
  if (!isConfiguredValue(process.env.HARNESS_URL)
      && isConfiguredValue(process.env.HARNESS_API_KEY)
      && isConfiguredValue(process.env.HARNESS_ACCOUNT_ID)) {
    process.env.HARNESS_URL = "https://app.harness.io";
    changes.push({ target: "HARNESS_URL", source: "Harness SaaS default" });
  }

  return Object.freeze({ applied: changes.length > 0, changes: Object.freeze(changes) });
}

module.exports = {
  applyIntegrationEnvAliases,
  firstConfigured,
  firstCsvValue,
  isConfiguredValue
};
