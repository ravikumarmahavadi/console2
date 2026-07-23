"use strict";

function answer(result, question = "") {
  const q = String(question).toLowerCase();
  if (/healthy|unhealthy|status/.test(q)) {
    const unhealthy = result.evidence.filter(item => !["HEALTHY", "SUCCESS", "OK", "OBSERVED"].includes(item.status));
    return unhealthy.length ? `${unhealthy.length} unhealthy item(s) were found. ${unhealthy.slice(0, 5).map(item => `${item.resourceType}/${item.resourceName}: ${item.summary}`).join(" ")}` : "Yes. No unhealthy items were found in the collected live evidence.";
  }
  if (/root cause|why|reason/.test(q)) return `${result.rootCause.rootCause} Confidence: ${Math.round(result.rootCause.confidence * 100)}%.`;
  if (/fix|remedy|heal|recommend/.test(q)) return `${result.recommendation.summary}${result.recommendation.exactFix ? ` Exact governed action: ${result.recommendation.exactFix}` : ""}`;
  return `${result.summary} Root cause: ${result.rootCause.rootCause} Recommendation: ${result.recommendation.summary}`;
}

module.exports = { answer };
