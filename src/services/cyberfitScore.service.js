"use strict";

const { AcronisClient } = require("./acronisClient.service");
const { normalizeHostname, pickFirst } = require("../utils/helpers");
const { mapProtection, mapResourceStatusItem, filterStatusesByTenant } = require("./devicesProtection.service");

function extractCyberfitAttribute(item) {
  const attrs = item && item.context && Array.isArray(item.context.attributes)
    ? item.context.attributes
    : [];
  return attrs.find((a) => a && a.name === "cyberfit") || null;
}

function getDetail(details, key) {
  if (!Array.isArray(details)) return null;
  const entry = details.find((d) => d && d.key === key);
  return entry ? entry.value : null;
}

function mapCyberfitScore(item) {
  const cyberfitAttr = extractCyberfitAttribute(item);

  if (!cyberfitAttr) {
    return { score: null, assessment_date: null, metrics: null };
  }

  const details = cyberfitAttr.details || [];
  const score = getDetail(details, "cyberfit_score_value");
  const assessmentDate = getDetail(details, "cyberfit_score_assessment_date");
  const rawMetrics = getDetail(details, "cyberfit_score_metrics");

  let metrics = null;
  if (rawMetrics && typeof rawMetrics === "object") {
    metrics = {};
    const metricKeys = ["antimalware", "backup", "firewall", "vpn", "disk_encryption", "ntlm"];
    for (const key of metricKeys) {
      const m = rawMetrics[key];
      metrics[key] = m
        ? { current: m.current ?? null, max: m.max ?? null }
        : { current: null, max: null };
    }
  }

  return {
    score: score !== null ? Number(score) : null,
    assessment_date: assessmentDate || null,
    metrics
  };
}

function buildStatusByHostname(resourceStatuses) {
  const map = new Map();
  for (const item of resourceStatuses) {
    const name = item && item.context && item.context.name ? item.context.name : null;
    if (!name) continue;
    const key = normalizeHostname(name);
    if (key && !map.has(key)) {
      map.set(key, item);
    }
  }
  return map;
}

function mapDevice(agent, matchedRawStatus) {
  const mappedStatus = matchedRawStatus ? mapResourceStatusItem(matchedRawStatus) : null;
  const cyberfit = mapCyberfitScore(matchedRawStatus);

  return {
    agent_id: pickFirst(agent, ["agent_id", "id"]),
    hostname: pickFirst(agent, ["hostname"]) || null,
    tenant_id: pickFirst(agent, ["tenant_id", "tenant.id"]),
    online: agent.online ?? null,
    cyberfit_score: cyberfit.score,
    cyberfit_assessment_date: cyberfit.assessment_date,
    cyberfit_metrics: cyberfit.metrics,
    protection: mapProtection(mappedStatus)
  };
}

async function getDevicesCyberfitScore(filters = {}) {
  const acronisClient = new AcronisClient();
  const tenantId = filters.tenant_id || "";

  const [agents, resourceStatusesRaw] = await Promise.all([
    acronisClient.listAgents({ ...filters, tenant_id: tenantId }),
    acronisClient.listResourceStatuses({ include_attributes: true })
  ]);

  const resourceStatuses = filterStatusesByTenant(resourceStatusesRaw, tenantId);
  const statusByHostname = buildStatusByHostname(resourceStatuses);

  return agents.map((agent) => {
    const hostname = pickFirst(agent, ["hostname"]) || null;
    const key = normalizeHostname(hostname);
    const matchedRawStatus = key ? statusByHostname.get(key) || null : null;
    return mapDevice(agent, matchedRawStatus);
  });
}

async function getDevicesCyberfitScoreWithClient(acronisClient, filters = {}) {
  const tenantId = filters.tenant_id || "";

  const [agents, resourceStatusesRaw] = await Promise.all([
    acronisClient.listAgents({ ...filters, tenant_id: tenantId }),
    acronisClient.listResourceStatuses({ include_attributes: true })
  ]);

  const resourceStatuses = filterStatusesByTenant(resourceStatusesRaw, tenantId);
  const statusByHostname = buildStatusByHostname(resourceStatuses);

  return agents.map((agent) => {
    const hostname = pickFirst(agent, ["hostname"]) || null;
    const key = normalizeHostname(hostname);
    const matchedRawStatus = key ? statusByHostname.get(key) || null : null;
    return mapDevice(agent, matchedRawStatus);
  });
}

module.exports = {
  getDevicesCyberfitScore,
  getDevicesCyberfitScoreWithClient
};
