"use strict";

const { AcronisClient } = require("./acronisClient.service");
const {
  normalizeKey,
  getByPath,
  pickFirst,
  toIsoOrNull,
  toTimestampOrNaN
} = require("../utils/helpers");

function sortByDescStartedAt(items) {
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

// --- Mappers ---

function mapTaskItem(item) {
  const startedAt = toIsoOrNull(
    pickFirst(item, ["started_at", "start_time", "created_at", "queued_at"])
  );
  const completedAt = toIsoOrNull(
    pickFirst(item, ["completed_at", "finish_time", "ended_at"])
  );

  return {
    task_id: pickFirst(item, ["id", "task_id"]) || null,
    type: pickFirst(item, ["type", "task_type", "name"]) || null,
    state: normalizeKey(pickFirst(item, ["state", "status"])) || null,
    result: normalizeKey(pickFirst(item, ["result", "result_code", "completion_result"])) || null,
    started_at: startedAt,
    completed_at: completedAt,
    resource_name: pickFirst(item, [
      "resource_name",
      "context.name",
      "resource.name",
      "target.name"
    ]) || null,
    tenant_id: pickFirst(item, [
      "tenant_id",
      "tenant.id",
      "context.tenant_id"
    ]) || null,
    _sort_ts: toTimestampOrNaN(startedAt)
  };
}

function mapActivityItem(item) {
  const startedAt = toIsoOrNull(
    pickFirst(item, ["started_at", "start_time", "created_at"])
  );
  const completedAt = toIsoOrNull(
    pickFirst(item, ["completed_at", "finish_time", "ended_at"])
  );

  return {
    activity_id: pickFirst(item, ["id", "activity_id"]) || null,
    type: pickFirst(item, ["type", "activity_type", "name"]) || null,
    state: normalizeKey(pickFirst(item, ["state", "status"])) || null,
    result: normalizeKey(pickFirst(item, ["result", "result_code", "completion_result"])) || null,
    started_at: startedAt,
    completed_at: completedAt,
    resource_name: pickFirst(item, [
      "resource_name",
      "context.name",
      "resource.name",
      "target.name"
    ]) || null,
    _sort_ts: toTimestampOrNaN(startedAt)
  };
}

// --- Funciones públicas ---

async function getTasks(filters = {}) {
  const acronisClient = new AcronisClient();
  const sinceHours = filters.since_hours || 24;
  const completedAt_gte = new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString();

  const rawTasks = await acronisClient.listTasks({
    tenant_id: filters.tenant_id || "",
    state: filters.state || "",
    completedAt_gte,
    limit: filters.limit
  });

  let mapped = rawTasks.map(mapTaskItem);

  if (filters.state) {
    const targetState = normalizeKey(filters.state);
    mapped = mapped.filter((item) => item.state === targetState);
  }

  sortByDescStartedAt(mapped);
  return stripInternalFields(mapped);
}

async function getActivities(filters = {}) {
  const acronisClient = new AcronisClient();
  const sinceHours = filters.since_hours || 24;
  const completedAt_gte = new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString();

  const rawActivities = await acronisClient.listActivities({
    tenant_id: filters.tenant_id || "",
    state: filters.state || "",
    completedAt_gte,
    limit: filters.limit
  });

  let mapped = rawActivities.map(mapActivityItem);

  if (filters.state) {
    const targetState = normalizeKey(filters.state);
    mapped = mapped.filter((item) => item.state === targetState);
  }

  sortByDescStartedAt(mapped);
  return stripInternalFields(mapped);
}

async function getTasksWithClient(acronisClient, filters = {}) {
  const sinceHours = filters.since_hours || 24;
  const completedAt_gte = new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString();

  const rawTasks = await acronisClient.listTasks({
    tenant_id: filters.tenant_id || "",
    state: filters.state || "",
    completedAt_gte,
    limit: filters.limit
  });

  let mapped = rawTasks.map(mapTaskItem);

  if (filters.state) {
    const targetState = normalizeKey(filters.state);
    mapped = mapped.filter((item) => item.state === targetState);
  }

  sortByDescStartedAt(mapped);
  return stripInternalFields(mapped);
}

async function getActivitiesWithClient(acronisClient, filters = {}) {
  const sinceHours = filters.since_hours || 24;
  const completedAt_gte = new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString();

  const rawActivities = await acronisClient.listActivities({
    tenant_id: filters.tenant_id || "",
    state: filters.state || "",
    completedAt_gte,
    limit: filters.limit
  });

  let mapped = rawActivities.map(mapActivityItem);

  if (filters.state) {
    const targetState = normalizeKey(filters.state);
    mapped = mapped.filter((item) => item.state === targetState);
  }

  sortByDescStartedAt(mapped);
  return stripInternalFields(mapped);
}

module.exports = {
  getTasks,
  getActivities,
  getTasksWithClient,
  getActivitiesWithClient
};
