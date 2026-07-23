"use strict";

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store"
  });
  res.end(body);
}

function handler(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/health") {
    const forcedFailure = String(process.env.FORCE_HEALTH_FAILURE || "false").toLowerCase() === "true";
    return json(res, forcedFailure ? 503 : 200, {
      status: forcedFailure ? "DOWN" : "UP",
      service: "topoflow-demo-order-api",
      commitSha: process.env.GIT_COMMIT || "local",
      imageDigest: process.env.IMAGE_DIGEST || "unknown",
      timestamp: new Date().toISOString()
    });
  }
  if (url.pathname === "/ready") return json(res, 200, { status: "READY", service: "topoflow-demo-order-api" });
  if (url.pathname === "/version") return json(res, 200, { service: "topoflow-demo-order-api", version: "1.0.0", commitSha: process.env.GIT_COMMIT || "local" });
  if (url.pathname === "/") return json(res, 200, { message: "TopoFlow demo order API", health: "/health" });
  return json(res, 404, { error: "Not found" });
}

module.exports = { handler };
