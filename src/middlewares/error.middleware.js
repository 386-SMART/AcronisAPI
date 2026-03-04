"use strict";

const { extractErrorMessage } = require("../services/acronisClient.service");

class HttpError extends Error {
  constructor(statusCode, message, details) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.details = details || null;
  }
}

function notFoundHandler(req, res, next) {
  next(new HttpError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

function errorHandler(err, req, res, next) {
  void req;
  void next;

  const derivedStatusCode =
    Number(err && (err.statusCode || err.status)) ||
    Number(err && err.response && err.response.status) ||
    500;
  const statusCode = derivedStatusCode >= 400 && derivedStatusCode <= 599 ? derivedStatusCode : 500;

  const payload = {
    error: {
      status: statusCode,
      message: err && err.message ? err.message : "Internal server error"
    }
  };

  if (err && err.code) {
    payload.error.code = err.code;
  }

  if (err && err.details) {
    payload.error.details = err.details;
  }

  if (err && err.response && err.response.data) {
    payload.error.upstream_error = extractErrorMessage(err);
  }

  res.status(statusCode).json(payload);
}

module.exports = {
  HttpError,
  notFoundHandler,
  errorHandler
};
