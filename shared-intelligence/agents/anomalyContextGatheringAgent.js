"use strict";

const { evolve } = require("../core/immutableContext");

function normalizeResult(source, result) {
  if (result.status === "fulfilled") return { source, success: true, value: result.value };
  return { source, success: false, error: String(result.reason?.message || result.reason || "Unknown collection error") };
}

async function gather(context, registry, requestedSources = []) {
  const sources = requestedSources.length ? requestedSources : registry.status().filter(item => item.enabled).map(item => item.name);
  const settled = await Promise.allSettled(sources.map(async source => {
    const connector = registry.get(source);
    if (!connector) throw new Error(`Connector ${source} is unavailable`);
    const evidence = await connector.collectEvidence(context.resolved || context.incident || context);
    return { evidence: Array.isArray(evidence) ? evidence : [], collectedAt: new Date().toISOString() };
  }));
  const connectorResults = settled.map((result, index) => normalizeResult(sources[index], result));
  const evidence = connectorResults.flatMap(item => item.success ? item.value.evidence : []);
  const anomalies = evidence.filter(item => !/HEALTHY|INFO|SUCCESS/i.test(String(item.status || item.severity || "")));
  const deploymentPayloads = evidence.filter(item => /build|pipeline|deployment|commit|artifact/i.test(`${item.resourceType || ""} ${item.source || ""}`));
  return evolve(context, {
    evidence,
    connectorResults,
    anomalyContext: {
      collectedAt: new Date().toISOString(),
      evidenceCount: evidence.length,
      anomalyCount: anomalies.length,
      deploymentPayloadCount: deploymentPayloads.length,
      anomalies,
      deploymentPayloads
    }
  }, "AnomalyDetectionContextGatheringAgent");
}

module.exports = { gather };
