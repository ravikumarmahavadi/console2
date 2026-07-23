"use strict";
const { result } = require("../core/agentUtils");

function analyze(input = {}) {
  const intents = Array.isArray(input.intents) ? input.intents : [];
  const now = Date.now();
  const findings = intents.map((intent) => {
    const expires = intent.expiresAt ? Date.parse(intent.expiresAt) : NaN;
    const expired = Number.isFinite(expires) && expires < now;
    const expected = JSON.stringify(intent.expectedState || {});
    const actual = JSON.stringify(intent.actualState || {});
    const stateMismatch = expected !== actual;
    return {
      ...intent,
      expired,
      stateMismatch,
      drift: expired && stateMismatch,
      action: expired && stateMismatch ? "NOTIFY_OR_CREATE_REVERT_PR" : "NONE"
    };
  });
  return result("IntentDriftAgent", input, {
    findings,
    driftCount: findings.filter((x) => x.drift).length,
    automaticWriteAllowed: false,
    reason: "Conversational intent requires confirmed auditable intent record and approval before reversion"
  });
}
module.exports = { analyze };
