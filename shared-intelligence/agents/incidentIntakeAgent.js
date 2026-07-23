"use strict";

const crypto = require("crypto");

function normalize(input = {}) {
  const source = String(input.source || input.triggerSource || "MANUAL").toUpperCase();
  const service = String(input.service || input.application || input.targetName || "").trim() || null;
  const namespace = String(input.namespace || "dev").trim();
  return {
    incidentId: input.incidentId || `INC-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    source,
    eventType: String(input.eventType || input.intent || "INVESTIGATION").toUpperCase(),
    severity: String(input.severity || "MEDIUM").toUpperCase(),
    service,
    application: input.application || service,
    environment: input.environment || namespace,
    cluster: input.cluster || process.env.K8S_CLUSTER_NAME || "current-context",
    namespace,
    question: input.question || null,
    requestedAction: input.requestedAction || null,
    requestedBy: input.requestedBy || input.approvedBy || "TopoFlow User",
    timestamp: input.timestamp || new Date().toISOString(),
    raw: input
  };
}

module.exports = { normalize };
