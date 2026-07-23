"use strict";
const path = require("path");
const registry = require("../config/agentRegistry");
const { boolEnv } = require("../core/agentUtils");

function status() {
  return Object.entries(registry).map(([key, item]) => ({
    key,
    agent: item.module,
    enabled: boolEnv(item.enabledEnv, true),
    enabledEnv: item.enabledEnv,
    mode: "ADVISORY"
  }));
}

function run(key, input) {
  const item = registry[key];
  if (!item) {
    const error = new Error(`Unknown proactive agent: ${key}`);
    error.statusCode = 404;
    throw error;
  }
  if (!boolEnv(item.enabledEnv, true)) {
    const error = new Error(`${item.module} is disabled by ${item.enabledEnv}`);
    error.statusCode = 403;
    throw error;
  }
  const agent = require(path.join("..", "agents", item.module));
  if (typeof agent.analyze !== "function") throw new Error(`${item.module} does not export analyze()`);
  return agent.analyze(input || {});
}

module.exports = { status, run };
