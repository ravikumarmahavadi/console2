"use strict";

const express = require("express");
const { safeReadServiceMappings } = require("../services/serviceMappingReadService");

const router = express.Router();

router.get("/", (_req, res) => {
  const payload = safeReadServiceMappings();
  res.status(payload.success ? 200 : 500).json(payload);
});

router.get("/validate", (_req, res) => {
  const payload = safeReadServiceMappings();
  res.status(payload.success ? 200 : 500).json({
    ...payload,
    validation: {
      valid: payload.success && payload.summary.errors === 0,
      mappingCount: payload.summary.total,
      errors: payload.mappings.flatMap(mapping => mapping.issues
        .filter(issue => issue.includes("required"))
        .map(issue => ({ mappingId: mapping.id, issue }))),
      warnings: payload.mappings.flatMap(mapping => mapping.issues
        .filter(issue => !issue.includes("required"))
        .map(issue => ({ mappingId: mapping.id, issue })))
    }
  });
});

module.exports = router;
