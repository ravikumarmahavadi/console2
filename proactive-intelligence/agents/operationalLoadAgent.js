"use strict";
const { number, clamp, riskLevel, result } = require("../core/agentUtils");

function analyze(input = {}) {
  const alertVolume = clamp(number(input.alertVolumeRisk, 0));
  const overnight = clamp(number(input.overnightPageRisk, 0));
  const duplication = clamp(number(input.duplicateAlertRisk, 0));
  const escalation = clamp(number(input.escalationRisk, 0));
  const coverage = clamp(number(input.coverageGapRisk, 0));
  const score = Math.round(alertVolume * .3 + overnight * .25 + duplication * .2 + escalation * .15 + coverage * .1);
  return result("OperationalLoadAgent", input, {
    teamLevelOnly: true,
    score,
    level: riskLevel(score),
    factors: { alertVolume, overnight, duplication, escalation, coverage },
    prohibitedUses: ["individual sentiment scoring", "mental-health inference", "employee performance ranking"]
  });
}
module.exports = { analyze };
