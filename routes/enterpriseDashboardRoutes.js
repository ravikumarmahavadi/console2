"use strict";

const express = require("express");
const { buildEnterpriseDashboard } = require("../services/enterpriseDashboardService");

const router = express.Router();

router.get("/", async (_req, res) => {
  try {
    const payload = await buildEnterpriseDashboard();
    res.json(payload);
  } catch (error) {
    res.status(500).json({
      success: false,
      generatedAt: new Date().toISOString(),
      error: "Enterprise dashboard data is unavailable.",
      detail: process.env.NODE_ENV === "development" ? String(error?.message || error) : undefined
    });
  }
});

module.exports = router;
