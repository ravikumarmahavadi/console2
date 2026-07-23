"use strict";

async function collect(context, registry, requestedSources = []) {
  const selected = requestedSources.length
    ? requestedSources.map(source => registry.get(source)).filter(Boolean)
    : registry.enabled();

  const results = await Promise.allSettled(selected.map(async connector => ({
    connector: connector.name,
    evidence: await connector.collectEvidence(context)
  })));

  const evidence = [];
  const connectorResults = [];
  results.forEach((result, index) => {
    const connectorName = selected[index]?.name || "UNKNOWN";
    if (result.status === "fulfilled") {
      evidence.push(...(result.value.evidence || []));
      connectorResults.push({ connector: connectorName, success: true, count: result.value.evidence?.length || 0 });
    } else {
      connectorResults.push({ connector: connectorName, success: false, count: 0, error: result.reason?.message || "Evidence collection failed" });
    }
  });

  return { evidence, connectorResults };
}

module.exports = { collect };
