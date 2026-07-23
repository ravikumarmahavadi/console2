"use strict";
const express = require("express");
const router = express.Router();
const service = require("../services/agentService");

router.get("/status", (_req, res) => {
  res.json({ ok: true, agents: service.status() });
});

router.post("/:agent/analyze", (req, res) => {
  try {
    res.json({ ok: true, data: service.run(req.params.agent, req.body || {}) });
  } catch (error) {
    res.status(error.statusCode || 500).json({ ok: false, error: error.message });
  }
});

module.exports = router;
