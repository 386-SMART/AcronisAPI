"use strict";

function normalizeKey(value) {
  if (value === undefined || value === null) {
    return "";
  }

  const normalized = String(value).trim().toLowerCase();
  return normalized;
}

function normalizeHostname(value) {
  const normalized = normalizeKey(value);
  if (!normalized) {
    return "";
  }

  const dotIndex = normalized.indexOf(".");
  if (dotIndex === -1) {
    return normalized;
  }

  return normalized.slice(0, dotIndex);
}

function getByPath(source, path) {
  if (!source || typeof source !== "object") {
    return null;
  }

  const segments = path.split(".");
  let current = source;

  for (const segment of segments) {
    if (
      current &&
      typeof current === "object" &&
      Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      current = current[segment];
      continue;
    }

    return null;
  }

  return current;
}

function pickFirst(source, paths) {
  for (const path of paths) {
    const value = getByPath(source, path);
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }

  return null;
}

function toIsoOrNull(value) {
  if (!value) {
    return null;
  }

  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) {
    return null;
  }

  return new Date(ms).toISOString();
}

function toTimestampOrNaN(value) {
  if (!value) {
    return Number.NaN;
  }

  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : Number.NaN;
}

module.exports = {
  normalizeKey,
  normalizeHostname,
  getByPath,
  pickFirst,
  toIsoOrNull,
  toTimestampOrNaN
};
