"use strict";

const { AcronisClient } = require("./acronisClient.service");
const {
  normalizeKey,
  normalizeHostname,
  getByPath,
  pickFirst,
  toIsoOrNull,
  toTimestampOrNaN
} = require("../utils/helpers");

const DEFAULT_LIST_LIMIT = 500;
const MAX_ALERTS_PER_WIDGET = 5;

function normalizeSeverity(value) {
  const raw = normalizeKey(value);

  if (!raw) {
    return "INFO";
  }

  if (raw.includes("critical") || raw === "high" || raw.includes("error")) {
    return "CRITICAL";
  }

  if (raw.includes("warning") || raw === "warn" || raw === "medium") {
    return "WARNING";
  }

  return "INFO";
}

function normalizeStatus(value) {
  const raw = normalizeKey(value);
  return raw ? raw.toUpperCase() : null;
}

function mapResourceName(item) {
  const fromDetails = item && item.details && item.details.resourceName
    ? item.details.resourceName
    : null;

  if (fromDetails) return fromDetails;

  return pickFirst(item, [
    "resource_name",
    "hostname",
    "context.name",
    "context.user_defined_name",
    "resource.name",
    "entity.name",
    "source.name",
    "target.name"
  ]);
}

function buildAlertDescription(item) {
  const details = item && item.details;
  if (!details || typeof details !== "object") {
    return null;
  }

  const daysPassed = details.daysPassed !== undefined ? details.daysPassed : null;
  if (daysPassed !== null) {
    return `Machine has been offline for ${daysPassed} day(s).`;
  }

  const errorCode = details.errorMessage &&
    details.errorMessage.kbLink &&
    details.errorMessage.kbLink.serCode
    ? details.errorMessage.kbLink.serCode
    : null;

  if (errorCode) {
    return errorCode;
  }

  return null;
}

function matchesHostnameLike(value, hostnameLike) {
  if (!hostnameLike) {
    return true;
  }

  const resourceKey = normalizeHostname(value);
  const queryKey = normalizeHostname(hostnameLike);

  if (!queryKey) {
    return true;
  }

  return resourceKey.includes(queryKey);
}

function buildPayloadSummary(eventItem) {
  const directSummary = pickFirst(eventItem, [
    "payload_summary",
    "message",
    "description",
    "details.message",
    "payload.message",
    "payload.description"
  ]);

  if (directSummary !== null) {
    const value = String(directSummary);
    return value.length > 240 ? `${value.slice(0, 237)}...` : value;
  }

  const payloadObject = pickFirst(eventItem, ["payload", "details", "data", "context"]);
  if (payloadObject === null) {
    return null;
  }

  if (typeof payloadObject === "string") {
    return payloadObject.length > 240 ? `${payloadObject.slice(0, 237)}...` : payloadObject;
  }

  try {
    const serialized = JSON.stringify(payloadObject);
    return serialized.length > 240 ? `${serialized.slice(0, 237)}...` : serialized;
  } catch (error) {
    void error;
    return null;
  }
}

function mapAlertItem(item) {
  const resourceName = (item && item.details && item.details.resourceName)
    ? String(item.details.resourceName)
    : null;

  const hostname = resourceName
    ? resourceName.split(".")[0]
    : null;

  const resourceId = (item && item.details && item.details.resourceId)
    ? String(item.details.resourceId)
    : null;

  const createdAt = toIsoOrNull(
    pickFirst(item, ["createdAt", "created_at", "receivedAt", "timestamp"])
  );

  const title = pickFirst(item, ["type", "title", "name"]) || null;

  const tenantId = (item && item.tenant && item.tenant.id)
    ? String(item.tenant.id)
    : null;

  return {
    id: pickFirst(item, ["id", "alert_id"]) || null,
    severity: normalizeSeverity(
      pickFirst(item, ["severity", "level", "priority"])
    ),
    title,
    description: buildAlertDescription(item),
    resource_name: resourceName,
    hostname,
    resource_id: resourceId,
    tenant_id: tenantId,
    category: pickFirst(item, ["category"]) || null,
    created_at: createdAt,
    updated_at: toIsoOrNull(pickFirst(item, ["updatedAt", "updated_at"])) || null,
    status: null,
    _sort_ts: toTimestampOrNaN(createdAt)
  };
}

function mapEventItem(item) {
  const resourceName = mapResourceName(item);
  const occurredAt = toIsoOrNull(
    pickFirst(item, [
      "occurred_at",
      "event_time",
      "created_at",
      "timestamp",
      "time"
    ])
  );

  return {
    id: pickFirst(item, ["id", "event_id"]) || null,
    type: pickFirst(item, ["type", "event_type", "name", "category"]) || null,
    resource_name: resourceName || null,
    hostname: resourceName || null,
    occurred_at: occurredAt,
    payload_summary: buildPayloadSummary(item),
    _sort_ts: toTimestampOrNaN(occurredAt)
  };
}

function sortByDescTimestamp(items) {
  return items.sort((a, b) => {
    const aTs = Number.isFinite(a._sort_ts) ? a._sort_ts : -1;
    const bTs = Number.isFinite(b._sort_ts) ? b._sort_ts : -1;
    return bTs - aTs;
  });
}

function stripInternalFields(items) {
  return items.map((item) => {
    const cloned = { ...item };
    delete cloned._sort_ts;
    return cloned;
  });
}

function computeSinceIso(since) {
  if (since) {
    return since;
  }

  return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
}

async function getAlerts(filters = {}) {
  const acronisClient = new AcronisClient();
  const rawAlerts = await acronisClient.listAlerts({
    tenant_id: filters.tenant_id || "",
    limit: filters.limit || DEFAULT_LIST_LIMIT
  });

  let mapped = rawAlerts.map(mapAlertItem);

  if (filters.hostname_like) {
    mapped = mapped.filter((item) => matchesHostnameLike(item.hostname, filters.hostname_like));
  }

  if (filters.severity) {
    const targetSeverity = normalizeSeverity(filters.severity);
    mapped = mapped.filter((item) => item.severity === targetSeverity);
  }

  sortByDescTimestamp(mapped);
  return stripInternalFields(mapped);
}

async function getEvents(filters = {}) {
  const acronisClient = new AcronisClient();
  const since = computeSinceIso(filters.since);

  const rawEvents = await acronisClient.listEvents({
    tenant_id: filters.tenant_id || "",
    limit: filters.limit || DEFAULT_LIST_LIMIT,
    since,
    subscription_id: filters.subscription_id || ""
  });

  let mapped = rawEvents.map(mapEventItem);

  if (filters.hostname_like) {
    mapped = mapped.filter((item) => matchesHostnameLike(item.hostname, filters.hostname_like));
  }

  sortByDescTimestamp(mapped);
  return stripInternalFields(mapped);
}

function deriveState(alerts) {
  if (alerts.some((item) => item.severity === "CRITICAL")) {
    return "CRITICAL";
  }

  if (alerts.some((item) => item.severity === "WARNING")) {
    return "WARNING";
  }

  return "OK";
}

function computeLastCheck(alerts, events) {
  let bestTs = Number.NaN;

  for (const alert of alerts) {
    const ts = toTimestampOrNaN(alert.created_at);
    if (!Number.isFinite(ts)) {
      continue;
    }

    if (!Number.isFinite(bestTs) || ts > bestTs) {
      bestTs = ts;
    }
  }

  for (const eventItem of events) {
    const ts = toTimestampOrNaN(eventItem.occurred_at);
    if (!Number.isFinite(ts)) {
      continue;
    }

    if (!Number.isFinite(bestTs) || ts > bestTs) {
      bestTs = ts;
    }
  }

  if (!Number.isFinite(bestTs)) {
    return null;
  }

  return new Date(bestTs).toISOString();
}

function groupByNormalizedHostname(items) {
  const grouped = new Map();

  for (const item of items) {
    const key = normalizeHostname(item.hostname || item.resource_name);
    if (!key) {
      continue;
    }

    if (!grouped.has(key)) {
      grouped.set(key, []);
    }

    grouped.get(key).push(item);
  }

  return grouped;
}

async function getMonitoringWidgets(filters = {}) {
  const acronisClient = new AcronisClient();
  const tenantId = filters.tenant_id || "";
  const hostnameLike = filters.hostname_like || "";
  const since = computeSinceIso(filters.since);

  const [agents, alerts, events] = await Promise.all([
    acronisClient.listAgents({
      tenant_id: tenantId,
      hostname_like: hostnameLike
    }),
    getAlerts({
      tenant_id: tenantId,
      hostname_like: hostnameLike
    }),
    getEvents({
      tenant_id: tenantId,
      hostname_like: hostnameLike,
      since,
      subscription_id: filters.subscription_id || ""
    })
  ]);

  const alertsByHost = groupByNormalizedHostname(alerts);
  const eventsByHost = groupByNormalizedHostname(events);

  const widgetsSummary = {
    ok_count: 0,
    warning_count: 0,
    critical_count: 0
  };

  const items = agents.map((agent) => {
    const rawAgentId = pickFirst(agent, ["agent_id", "id"]);
    const agentId = rawAgentId !== null ? String(rawAgentId) : null;
    const hostname = pickFirst(agent, ["hostname"]);
    const tenant = pickFirst(agent, ["tenant_id", "tenant.id"]);
    const online = typeof pickFirst(agent, ["online"]) === "boolean" ? pickFirst(agent, ["online"]) : null;

    const hostKey = normalizeHostname(hostname);
    const hostAlerts = hostKey && alertsByHost.has(hostKey) ? alertsByHost.get(hostKey) : [];
    const hostEvents = hostKey && eventsByHost.has(hostKey) ? eventsByHost.get(hostKey) : [];

    const sortedAlerts = sortByDescTimestamp([...hostAlerts]);
    const state = deriveState(sortedAlerts);
    const lastCheck = computeLastCheck(sortedAlerts, hostEvents);

    if (state === "CRITICAL") {
      widgetsSummary.critical_count += 1;
    } else if (state === "WARNING") {
      widgetsSummary.warning_count += 1;
    } else {
      widgetsSummary.ok_count += 1;
    }

    return {
      agent_id: agentId,
      hostname: hostname || null,
      tenant_id: tenant || null,
      online,
      state,
      last_check: lastCheck,
      alerts: stripInternalFields(sortedAlerts.slice(0, MAX_ALERTS_PER_WIDGET))
    };
  });

  return {
    widgets_summary: widgetsSummary,
    since,
    count: items.length,
    items
  };
}

async function getAlertsWithClient(acronisClient, filters = {}) {
  const rawAlerts = await acronisClient.listAlerts({
    tenant_id: filters.tenant_id || "",
    limit: filters.limit || DEFAULT_LIST_LIMIT
  });

  let mapped = rawAlerts.map(mapAlertItem);

  if (filters.hostname_like) {
    mapped = mapped.filter((item) => matchesHostnameLike(item.hostname, filters.hostname_like));
  }

  if (filters.severity) {
    const targetSeverity = normalizeSeverity(filters.severity);
    mapped = mapped.filter((item) => item.severity === targetSeverity);
  }

  sortByDescTimestamp(mapped);
  return stripInternalFields(mapped);
}

async function getEventsWithClient(acronisClient, filters = {}) {
  const since = computeSinceIso(filters.since);

  const rawEvents = await acronisClient.listEvents({
    tenant_id: filters.tenant_id || "",
    limit: filters.limit || DEFAULT_LIST_LIMIT,
    since,
    subscription_id: filters.subscription_id || ""
  });

  let mapped = rawEvents.map(mapEventItem);

  if (filters.hostname_like) {
    mapped = mapped.filter((item) => matchesHostnameLike(item.hostname, filters.hostname_like));
  }

  sortByDescTimestamp(mapped);
  return stripInternalFields(mapped);
}

async function getMonitoringWidgetsWithClient(acronisClient, filters = {}) {
  const tenantId = filters.tenant_id || "";
  const hostnameLike = filters.hostname_like || "";
  const since = computeSinceIso(filters.since);

  const [agents, alerts, events] = await Promise.all([
    acronisClient.listAgents({
      tenant_id: tenantId,
      hostname_like: hostnameLike
    }),
    getAlertsWithClient(acronisClient, {
      tenant_id: tenantId,
      hostname_like: hostnameLike
    }),
    getEventsWithClient(acronisClient, {
      tenant_id: tenantId,
      hostname_like: hostnameLike,
      since,
      subscription_id: filters.subscription_id || ""
    })
  ]);

  const alertsByHost = groupByNormalizedHostname(alerts);
  const eventsByHost = groupByNormalizedHostname(events);

  return agents.map((agent) => {
    const rawAgentId = pickFirst(agent, ["agent_id", "id"]);
    const agentId = rawAgentId !== null ? String(rawAgentId) : null;
    const hostname = pickFirst(agent, ["hostname"]);
    const tenant = pickFirst(agent, ["tenant_id", "tenant.id"]);
    const online = typeof pickFirst(agent, ["online"]) === "boolean" ? pickFirst(agent, ["online"]) : null;

    const hostKey = normalizeHostname(hostname);
    const hostAlerts = hostKey && alertsByHost.has(hostKey) ? alertsByHost.get(hostKey) : [];
    const hostEvents = hostKey && eventsByHost.has(hostKey) ? eventsByHost.get(hostKey) : [];

    const sortedAlerts = sortByDescTimestamp([...hostAlerts]);
    const state = deriveState(sortedAlerts);
    const lastCheck = computeLastCheck(sortedAlerts, hostEvents);

    return {
      agent_id: agentId,
      hostname: hostname || null,
      tenant_id: tenant || null,
      online,
      state,
      last_check: lastCheck,
      alerts: stripInternalFields(sortedAlerts.slice(0, MAX_ALERTS_PER_WIDGET))
    };
  });
}

module.exports = {
  getAlerts,
  getEvents,
  getMonitoringWidgets,
  getAlertsWithClient,
  getMonitoringWidgetsWithClient
};
