"use strict";

const dotenv = require("dotenv");
dotenv.config();

const express = require("express");

const healthRoutes = require("./routes/health.routes");
const acronisRoutes = require("./routes/acronis.routes");
const { notFoundHandler, errorHandler } = require("./middlewares/error.middleware");

const app = express();

app.use(express.json());

app.use("/health", healthRoutes);
app.use("/api/acronis", acronisRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
