"use strict";

function assess(context, evidence) {
  const unhealthy = evidence.filter(item => !["HEALTHY", "SUCCESS", "OK", "OBSERVED"].includes(item.status));
  const critical = unhealthy.some(item => item.severity === "CRITICAL");
  const high = unhealthy.some(item => item.severity === "HIGH");
  const serviceDown = unhealthy.some(item => item.resourceType === "Service" || item.resourceType === "Deployment");
  return {
    affectedService: context.service,
    namespace: context.namespace,
    environment: context.environment,
    customerImpactLikely: serviceDown && ["prod", "production"].includes(String(context.environment).toLowerCase()),
    blastRadius: context.resourceMap?.dependencies?.length ? "MULTI_SERVICE" : serviceDown ? "SERVICE" : "RESOURCE",
    downstreamServices: context.resourceMap?.dependencies || [],
    severity: critical ? "CRITICAL" : high ? "HIGH" : unhealthy.length ? "MEDIUM" : "INFO",
    rationale: unhealthy.length ? `${unhealthy.length} unhealthy evidence item(s) affect the resolved service context.` : "No unhealthy evidence was collected."
  };
}

module.exports = { assess };
