"use strict";

const { digest, evolve } = require("../core/immutableContext");

function fingerprint(state) { return digest(state || null); }

async function verify(context, connector, action, originalState) {
  const currentState = connector.captureState ? await connector.captureState(action) : null;
  const originalHash = fingerprint(originalState);
  const currentHash = fingerprint(currentState);
  return evolve(context, { driftCheck: { checkedAt: new Date().toISOString(), originalHash, currentHash, changed: originalHash !== currentHash, currentState } }, "DriftStateCheckerAgent");
}

module.exports = { fingerprint, verify };
