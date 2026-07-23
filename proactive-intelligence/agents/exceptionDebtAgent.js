"use strict";
const { result } = require("../core/agentUtils");

function analyze(input = {}) {
  const exceptions = Array.isArray(input.exceptions) ? input.exceptions : [];
  const now = Date.now();
  const assessed = exceptions.map((item) => {
    const expiry = item.expiresAt ? Date.parse(item.expiresAt) : NaN;
    const expired = Number.isFinite(expiry) && expiry < now;
    const daysRemaining = Number.isFinite(expiry) ? Math.ceil((expiry - now) / 86400000) : null;
    return { ...item, expired, daysRemaining, status: expired ? "EXPIRED" : daysRemaining != null && daysRemaining <= 7 ? "EXPIRING_SOON" : "ACTIVE" };
  });
  return result("ExceptionDebtAgent", input, {
    total: assessed.length,
    expired: assessed.filter((x) => x.expired).length,
    expiringSoon: assessed.filter((x) => x.status === "EXPIRING_SOON").length,
    exceptions: assessed,
    recommendedAction: assessed.some((x) => x.expired) ? "REQUEST_REVALIDATION_OR_GOVERNED_REVERSION" : "CONTINUE_MONITORING"
  });
}
module.exports = { analyze };
