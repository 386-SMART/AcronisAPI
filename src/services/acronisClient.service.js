"use strict";

const axios = require("axios");
const { randomUUID } = require("crypto");

const MAX_RETRIES_5XX = 2;
const DEFAULT_PAGE_LIMIT = 100;
const DEFAULT_TIMEOUT_MS = 30000;

function normalizeBaseUrl(host) {
  if (!host || !String(host).trim()) {
    throw new Error("Missing required env var: ACRONIS_HOST");
  }

  const trimmed = String(host).trim().replace(/\/$/, "");
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

function getEnv(name, required = true) {
  const value = process.env[name];
  if (required && (!value || !String(value).trim())) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value ? String(value).trim() : "";
}

function resolveDefaultClient() {
  const host = process.env.ACRONIS_HOST;
  const clientId = process.env.ACRONIS_CLIENT_ID;
  const clientSecret = process.env.ACRONIS_CLIENT_SECRET;

  if (host && String(host).trim() && clientId && String(clientId).trim() && clientSecret && String(clientSecret).trim()) {
    return {
      host: String(host).trim(),
      clientId: String(clientId).trim(),
      clientSecret: String(clientSecret).trim()
    };
  }

  // Sin variables legacy, usar la primera instancia configurada
  try {
    const { getInstances } = require("../config/instances");
    const instances = getInstances();
    if (instances.length > 0) {
      return { host: instances[0].host, clientId: instances[0].clientId, clientSecret: instances[0].clientSecret };
    }
  } catch (_) {
    // módulo no disponible
  }

  throw new Error("Missing required env var: ACRONIS_HOST");
}

function toNumber(value, fallback) {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorMessage(error) {
  const data = error && error.response && error.response.data;

  if (!data) {
    return error && error.message ? error.message : "Unknown error";
  }

  if (typeof data === "string") {
    return data;
  }

  if (data.error_description) {
    return data.error_description;
  }

  if (data.message) {
    return data.message;
  }

  if (data.error) {
    return typeof data.error === "string" ? data.error : JSON.stringify(data.error);
  }

  return JSON.stringify(data);
}

function extractItems(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (!payload || typeof payload !== "object") {
    return [];
  }

  if (Array.isArray(payload.items)) {
    return payload.items;
  }

  if (Array.isArray(payload.agents)) {
    return payload.agents;
  }

  if (Array.isArray(payload.resource_statuses)) {
    return payload.resource_statuses;
  }

  if (Array.isArray(payload.hardware_nodes)) {
    return payload.hardware_nodes;
  }

  if (Array.isArray(payload.alerts)) {
    return payload.alerts;
  }

  if (Array.isArray(payload.events)) {
    return payload.events;
  }

  if (Array.isArray(payload.tasks)) {
    return payload.tasks;
  }

  if (Array.isArray(payload.activities)) {
    return payload.activities;
  }

  if (Array.isArray(payload.policies)) {
    return payload.policies;
  }

  if (Array.isArray(payload.data)) {
    return payload.data;
  }

  return [];
}

function extractAfterCursor(payload) {
  if (!payload || typeof payload !== "object") {
    return "";
  }

  if (payload.paging && payload.paging.cursors && payload.paging.cursors.after) {
    return payload.paging.cursors.after;
  }

  if (payload.paging && payload.paging.next_cursor) {
    return payload.paging.next_cursor;
  }

  return "";
}

function extractTenantId(item) {
  return (
    (item && item.tenant_id) ||
    (item && item.tenant && item.tenant.id) ||
    (item && item.context && item.context.tenant_id) ||
    (item && item.resource && item.resource.tenant_id) ||
    null
  );
}

function extractEventTime(item) {
  return (
    (item && item.occurred_at) ||
    (item && item.created_at) ||
    (item && item.timestamp) ||
    (item && item.time) ||
    (item && item.event_time) ||
    null
  );
}

function toTimestampOrNaN(value) {
  if (!value) {
    return Number.NaN;
  }

  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : Number.NaN;
}

class AcronisClient {
  constructor(options = {}) {
    const needsDefaults = !options.host || !options.clientId || !options.clientSecret;
    const defaults = needsDefaults ? resolveDefaultClient() : {};
    this.baseUrl = normalizeBaseUrl(options.host || defaults.host);
    this.clientId = String(options.clientId || defaults.clientId).trim();
    this.clientSecret = String(options.clientSecret || defaults.clientSecret).trim();
    this.timeoutMs = toNumber(options.timeoutMs || process.env.ACRONIS_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
    this.pageLimit = toNumber(options.pageLimit || process.env.ACRONIS_PAGE_LIMIT, DEFAULT_PAGE_LIMIT);
    this.tokenCache = {
      value: "",
      expiresAt: 0
    };
  }

  async getAccessToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.tokenCache.value && this.tokenCache.expiresAt > now) {
      return this.tokenCache.value;
    }

    const encoded = Buffer.from(`${this.clientId}:${this.clientSecret}`, "utf8").toString("base64");
    const response = await axios.post(
      `${this.baseUrl}/api/2/idp/token`,
      "grant_type=client_credentials",
      {
        headers: {
          Authorization: `Basic ${encoded}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        timeout: this.timeoutMs
      }
    );

    const accessToken = response && response.data && response.data.access_token;
    if (!accessToken) {
      throw new Error("Token response did not include access_token");
    }

    const expiresInSeconds = toNumber(response && response.data && response.data.expires_in, 3600);
    const refreshBufferSeconds = 30;
    this.tokenCache.value = accessToken;
    this.tokenCache.expiresAt = now + Math.max(5, expiresInSeconds - refreshBufferSeconds) * 1000;

    return accessToken;
  }

  async requestWithRetry(requestFn, label) {
    let retries = 0;
    let allowTokenRefresh = true;

    while (true) {
      try {
        return await requestFn();
      } catch (error) {
        const status = error && error.response && error.response.status;

        if ((status === 401 || status === 403) && allowTokenRefresh) {
          allowTokenRefresh = false;
          await this.getAccessToken(true);
          continue;
        }

        if (status && status >= 500 && status < 600 && retries < MAX_RETRIES_5XX) {
          retries += 1;
          await sleep(300 * retries);
          continue;
        }

        if (!error.message || !error.message.includes(`Failed to ${label}.`)) {
          error.message = `Failed to ${label}. ${extractErrorMessage(error)}`;
        }

        throw error;
      }
    }
  }

  async get(path, params, label) {
    return this.requestWithRetry(async () => {
      const token = await this.getAccessToken(false);
      return axios.get(`${this.baseUrl}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`
        },
        params,
        timeout: this.timeoutMs
      });
    }, label);
  }

  async post(path, data, label) {
    return this.requestWithRetry(async () => {
      const token = await this.getAccessToken(false);
      return axios.post(`${this.baseUrl}${path}`, data, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        timeout: this.timeoutMs
      });
    }, label);
  }

  async delete(path, label) {
    return this.requestWithRetry(async () => {
      const token = await this.getAccessToken(false);
      return axios.delete(`${this.baseUrl}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`
        },
        timeout: this.timeoutMs
      });
    }, label);
  }

  async listPaginated(path, params, label) {
    const allItems = [];
    let afterCursor = "";

    while (true) {
      const pageLimit = toNumber(params && params.limit, this.pageLimit);
      const query = {
        ...params,
        limit: pageLimit
      };

      if (afterCursor) {
        query.after = afterCursor;
      }

      const response = await this.get(path, query, label);
      const items = extractItems(response.data);
      allItems.push(...items);

      const nextAfter = extractAfterCursor(response.data);
      if (!nextAfter || nextAfter === afterCursor) {
        break;
      }

      afterCursor = nextAfter;
    }

    return allItems;
  }

  async listAgents(filters = {}) {
    const params = {};

    if (filters.tenant_id) {
      params.tenant_id = filters.tenant_id;
    }

    if (typeof filters.online === "boolean") {
      params.online = filters.online;
    }

    if (filters.hostname_like) {
      params.hostname = filters.hostname_like;
      params.hostname_like = filters.hostname_like;
    }

    if (filters.os_family) {
      params.os_family = filters.os_family;
    }

    return this.listPaginated("/api/agent_manager/v2/agents", params, "list agents");
  }

  async listResourceStatuses(filters = {}) {
    const params = {
      type: "resource.machine"
    };

    if (filters.include_attributes === true) {
      params.include_attributes = true;
    }

    return this.listPaginated(
      "/api/resource_management/v4/resource_statuses",
      params,
      "list resource statuses"
    );
  }

  async getResourceStatusesRaw(filters = {}) {
    const params = {
      type: "resource.machine"
    };

    if (filters.include_attributes === true) {
      params.include_attributes = true;
    }

    const response = await this.get(
      "/api/resource_management/v4/resource_statuses",
      params,
      "get raw resource statuses"
    );

    return response.data;
  }

  async getTenantsRaw(filters = {}) {
    const params = {};

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    if (filters.parent_id) {
      params.parent_id = String(filters.parent_id);
    }

    if (filters.tenant_id) {
      params.id = String(filters.tenant_id);
    }

    const response = await this.get(
      "/api/2/tenants",
      params,
      "get raw tenants"
    );

    return response.data;
  }

  async listHardwareNodes(filters = {}) {
    const params = {};

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const hardwareNodes = await this.listPaginated(
      "/api/agent_manager/v2/hardware_nodes",
      params,
      "list hardware nodes"
    );

    if (!filters.tenant_id) {
      return hardwareNodes;
    }

    const tenantId = String(filters.tenant_id);
    return hardwareNodes.filter((node) => {
      const nodeTenantId =
        (node && node.tenant_id) ||
        (node && node.tenant && node.tenant.id) ||
        (node && node.context && node.context.tenant_id) ||
        null;

      return nodeTenantId !== null && String(nodeTenantId) === tenantId;
    });
  }

  async listAlerts(filters = {}) {
    const params = {};

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const alerts = await this.listPaginated("/api/alert_manager/v1/alerts", params, "list alerts");
    if (!filters.tenant_id) {
      return alerts;
    }

    const tenantId = String(filters.tenant_id);
    return alerts.filter((item) => {
      const itemTenantId = extractTenantId(item);
      return itemTenantId !== null && String(itemTenantId) === tenantId;
    });
  }

  async dismissAlert(alertId) {
    const path = `/api/alert_manager/v1/alerts/${alertId}`;
    try {
      const response = await this.delete(path, "dismiss alert");
      return response.data || null;
    } catch (error) {
      const status = error && error.response && error.response.status;
      if (status !== 405) {
        throw error;
      }
      // Fallback: algunas versiones de Acronis usan POST .../dismiss
      const response = await this.post(`${path}/dismiss`, {}, "dismiss alert (fallback)");
      return response.data || null;
    }
  }

  async listEventSubscriptions(filters = {}) {
    const params = {};

    if (filters.tenant_id) {
      params.tenant_id = String(filters.tenant_id);
    }

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const subscriptions = await this.listPaginated(
      "/api/event_manager/v1/subscriptions",
      params,
      "list event subscriptions"
    );

    if (!filters.tenant_id) {
      return subscriptions;
    }

    const tenantId = String(filters.tenant_id);
    return subscriptions.filter((item) => {
      const itemTenantId = extractTenantId(item);
      return itemTenantId !== null && String(itemTenantId) === tenantId;
    });
  }

  async resolveTopicIdByEventType(typeId) {
    const response = await this.get(
      "/api/event_manager/v1/types",
      { type_id: typeId },
      "resolve topic id from event type"
    );
    const types = extractItems(response.data);
    const first = Array.isArray(types) && types.length > 0 ? types[0] : null;
    return first && first.topic_id ? String(first.topic_id) : "";
  }

  async createEventSubscription(payload = {}) {
    const tenantId = payload.tenant_id ? String(payload.tenant_id).trim() : "";
    if (!tenantId) {
      const error = new Error("tenant_id is required to create event subscription");
      error.statusCode = 400;
      throw error;
    }

    const types = Array.isArray(payload.types)
      ? payload.types.map((item) => String(item).trim()).filter((item) => item)
      : [];
    if (types.length === 0) {
      const error = new Error("types[] is required to create event subscription");
      error.statusCode = 400;
      throw error;
    }

    const existing = await this.listEventSubscriptions({
      tenant_id: tenantId,
      limit: 1
    });
    if (existing.length > 0) {
      return {
        created: false,
        subscription: existing[0]
      };
    }

    const topicId =
      (payload.topic_id && String(payload.topic_id).trim()) ||
      (await this.resolveTopicIdByEventType(types[0]));

    if (!topicId) {
      const error = new Error("Unable to resolve topic_id from provided event types");
      error.statusCode = 400;
      throw error;
    }

    const body = {
      subscription_id:
        payload.subscription_id && String(payload.subscription_id).trim()
          ? String(payload.subscription_id).trim()
          : randomUUID(),
      tenant_depth: payload.tenant_depth || "DIRECT",
      auto_commit: payload.auto_commit === true,
      types,
      topic_id: topicId,
      session_timeout: payload.session_timeout || "PT5M",
      tenant_id: tenantId
    };

    if (payload.destination !== undefined) {
      body.destination = payload.destination;
    }

    if (payload.cel !== undefined) {
      body.cel = payload.cel;
    }

    const response = await this.post(
      "/api/event_manager/v1/subscriptions",
      body,
      "create event subscription"
    );

    return {
      created: true,
      subscription: response.data
    };
  }

  async listEvents(filters = {}) {
    const params = {};
    const subscriptionId = filters.subscription_id ? String(filters.subscription_id).trim() : "";

    if (!subscriptionId) {
      const error = new Error(
        "Missing Event Manager subscription_id query parameter"
      );
      error.statusCode = 400;
      throw error;
    }

    params.subscription_id = subscriptionId;

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const events = await this.listPaginated("/api/event_manager/v1/events", params, "list events");
    let filtered = events;

    if (filters.tenant_id) {
      const tenantId = String(filters.tenant_id);
      filtered = filtered.filter((item) => {
        const itemTenantId = extractTenantId(item);
        return itemTenantId !== null && String(itemTenantId) === tenantId;
      });
    }

    if (filters.since) {
      const sinceTs = toTimestampOrNaN(filters.since);
      if (Number.isFinite(sinceTs)) {
        filtered = filtered.filter((item) => {
          const eventTs = toTimestampOrNaN(extractEventTime(item));
          return Number.isFinite(eventTs) && eventTs >= sinceTs;
        });
      }
    }

    return filtered;
  }

  async getAlertsRaw(filters = {}) {
    const params = {};

    if (filters.tenant_id) {
      params.tenant_id = String(filters.tenant_id);
    }

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const response = await this.get(
      "/api/alert_manager/v1/alerts",
      params,
      "get raw alerts"
    );

    return response.data;
  }

  async getEventsRaw(filters = {}) {
    const params = {};
    const subscriptionId = filters.subscription_id ? String(filters.subscription_id).trim() : "";

    if (!subscriptionId) {
      const error = new Error(
        "Missing Event Manager subscription_id query parameter"
      );
      error.statusCode = 400;
      throw error;
    }

    params.subscription_id = subscriptionId;

    if (filters.tenant_id) {
      params.tenant_id = String(filters.tenant_id);
    }

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const response = await this.get(
      "/api/event_manager/v1/events",
      params,
      "get raw events"
    );

    return response.data;
  }

  async listTasks(filters = {}) {
    const params = {};

    if (filters.state) {
      params.state = String(filters.state);
    }

    if (filters.completedAt_lte) {
      params.completedAt_lte = String(filters.completedAt_lte);
    }

    if (filters.completedAt_gte) {
      params.completedAt_gte = String(filters.completedAt_gte);
    }

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const tasks = await this.listPaginated("/api/task_manager/v2/tasks", params, "list tasks");

    if (!filters.tenant_id) {
      return tasks;
    }

    const tenantId = String(filters.tenant_id);
    return tasks.filter((item) => {
      const itemTenantId = extractTenantId(item);
      return itemTenantId !== null && String(itemTenantId) === tenantId;
    });
  }

  async listActivities(filters = {}) {
    const params = {};

    if (filters.state) {
      params.state = String(filters.state);
    }

    if (filters.completedAt_lte) {
      params.completedAt_lte = String(filters.completedAt_lte);
    }

    if (filters.completedAt_gte) {
      params.completedAt_gte = String(filters.completedAt_gte);
    }

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const activities = await this.listPaginated("/api/task_manager/v2/activities", params, "list activities");

    if (!filters.tenant_id) {
      return activities;
    }

    const tenantId = String(filters.tenant_id);
    return activities.filter((item) => {
      const itemTenantId = extractTenantId(item);
      return itemTenantId !== null && String(itemTenantId) === tenantId;
    });
  }

  async listBackupPlans(filters = {}) {
    const params = {};

    if (filters.type) {
      params.type = String(filters.type);
    }

    if (filters.limit) {
      params.limit = toNumber(filters.limit, this.pageLimit);
    }

    const plans = await this.listPaginated("/api/policy_management/v4/policies", params, "list backup plans");

    if (!filters.tenant_id) {
      return plans;
    }

    const tenantId = String(filters.tenant_id);
    return plans.filter((item) => {
      const itemTenantId = extractTenantId(item);
      return itemTenantId !== null && String(itemTenantId) === tenantId;
    });
  }

  async getTenantUsage(tenantId) {
    const response = await this.get(
      `/api/2/tenants/${tenantId}/usages`,
      {},
      "get tenant usage"
    );
    return response.data;
  }
}

module.exports = {
  AcronisClient,
  extractErrorMessage
};
