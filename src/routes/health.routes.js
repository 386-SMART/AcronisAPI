"use strict";

const express = require("express");

const router = express.Router();

router.get("/", (req, res) => {
  void req;

  res.status(200).json({
    ok: true,
    service: "acronis-api",
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
