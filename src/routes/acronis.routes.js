"use strict";

const express = require("express");

const { HttpError } = require("../middlewares/error.middleware");
const { AcronisClient } = require("../services/acronisClient.service");
const {
  getDevicesProtection,
  getRawResourceStatuses,
  getDeviceSerials,
  getDevicesProtectionWithClient
} = require("../services/devicesProtection.service");
const {
  getAlerts,
  getEvents,
  getMonitoringWidgets,
  getAlertsWithClient,
  getMonitoringWidgetsWithClient
} = require("../services/monitoringWidgets.service");
const { getTasks, getActivities, getTasksWithClient, getActivitiesWithClient } = require("../services/tasks.service");
const { getDevicesWithPlans, getDevicesWithPlansWithClient } = require("../services/devicesWithPlans.service");
const { getDevicesCyberfitScore, getDevicesCyberfitScoreWithClient } = require("../services/cyberfitScore.service");
const { runOnAllInstances } = require("../services/multiInstance.service");
const { getInstanceCount } = require("../config/instances");

const router = express.Router();

function parseBooleanQuery(rawValue, fieldName) {
  if (rawValue === undefined) {
    return undefined;
  }

  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }

  if (normalized === "false" || normalized === "0") {
    return false;
  }

  throw new HttpError(400, `Invalid boolean value for "${fieldName}"`);
}

function normalizeStringQuery(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return "";
  }

  return String(rawValue).trim();
}

function parseSinceHoursQuery(rawValue, defaultValue = 24) {
  if (rawValue === undefined) {
    return defaultValue;
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new HttpError(400, "Invalid numeric value for \"since_hours\"");
  }

  return parsed;
}

function parseLimitQuery(rawValue) {
  if (rawValue === undefined) {
    return undefined;
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new HttpError(400, "Invalid numeric value for \"limit\"");
  }

  return Math.floor(parsed);
}

function requireNonEmptyString(value, fieldName) {
  const normalized = normalizeStringQuery(value);
  if (!normalized) {
    throw new HttpError(400, `"${fieldName}" is required`);
  }
  return normalized;
}

router.get("/devices/protection", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const includeHardware = parseBooleanQuery(req.query.include_hardware, "include_hardware") || false;
    const includeAttributes = Object.prototype.hasOwnProperty.call(req.query, "include_attributes")
      ? parseBooleanQuery(req.query.include_attributes, "include_attributes")
      : false;

    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      online: parseBooleanQuery(req.query.online, "online"),
      hostname_like: normalizeStringQuery(req.query.hostname_like),
      os_family: normalizeStringQuery(req.query.os_family),
      include_hardware: includeHardware,
      include_attributes: includeAttributes
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getDevicesProtectionWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const items = await getDevicesProtection(filters);
    res.status(200).json({
      count: items.length,
      filters,
      items
    });
  } catch (error) {
    next(error);
  }
});

router.get("/resource-statuses/raw", async (req, res, next) => {
  try {
    const includeAttributes = Object.prototype.hasOwnProperty.call(req.query, "include_attributes")
      ? parseBooleanQuery(req.query.include_attributes, "include_attributes")
      : false;

    const payload = await getRawResourceStatuses({
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      include_attributes: includeAttributes
    });

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/tenants/raw", async (req, res, next) => {
  try {
    const acronisClient = new AcronisClient();
    const payload = await acronisClient.getTenantsRaw({
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      parent_id: normalizeStringQuery(req.query.parent_id),
      limit: parseLimitQuery(req.query.limit)
    });

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/devices/serials", async (req, res, next) => {
  try {
    const items = await getDeviceSerials({
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      hostname_like: normalizeStringQuery(req.query.hostname_like)
    });

    res.status(200).json(items);
  } catch (error) {
    next(error);
  }
});

router.get("/alerts", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      hostname_like: normalizeStringQuery(req.query.hostname_like),
      severity: normalizeStringQuery(req.query.severity)
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getAlertsWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const items = await getAlerts(filters);
    res.status(200).json(items);
  } catch (error) {
    next(error);
  }
});

router.get("/event-subscriptions", async (req, res, next) => {
  try {
    const acronisClient = new AcronisClient();
    const items = await acronisClient.listEventSubscriptions({
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      limit: parseLimitQuery(req.query.limit)
    });

    res.status(200).json(items);
  } catch (error) {
    next(error);
  }
});

router.post("/event-subscriptions", async (req, res, next) => {
  try {
    const body = req.body || {};
    const acronisClient = new AcronisClient();

    const payload = await acronisClient.createEventSubscription({
      tenant_id: requireNonEmptyString(body.tenant_id, "tenant_id"),
      types: Array.isArray(body.types) ? body.types : [],
      destination: body.destination
    });

    res.status(payload.created ? 201 : 200).json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/events", async (req, res, next) => {
  try {
    const sinceHours = parseSinceHoursQuery(req.query.since_hours, 24);
    const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString();
    const subscriptionId = requireNonEmptyString(req.query.subscription_id, "subscription_id");

    const items = await getEvents({
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      hostname_like: normalizeStringQuery(req.query.hostname_like),
      since,
      subscription_id: subscriptionId
    });

    res.status(200).json(items);
  } catch (error) {
    next(error);
  }
});

router.get("/devices/monitoring-widgets", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const sinceHours = parseSinceHoursQuery(req.query.since_hours, 24);
    const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString();
    const subscriptionId = requireNonEmptyString(req.query.subscription_id, "subscription_id");

    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      hostname_like: normalizeStringQuery(req.query.hostname_like),
      since,
      subscription_id: subscriptionId
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getMonitoringWidgetsWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const payload = await getMonitoringWidgets(filters);
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/alerts/raw", async (req, res, next) => {
  try {
    const acronisClient = new AcronisClient();
    const payload = await acronisClient.getAlertsRaw({
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      limit: parseLimitQuery(req.query.limit)
    });

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/events/raw", async (req, res, next) => {
  try {
    const acronisClient = new AcronisClient();
    const subscriptionId = requireNonEmptyString(req.query.subscription_id, "subscription_id");
    const payload = await acronisClient.getEventsRaw({
      limit: parseLimitQuery(req.query.limit),
      subscription_id: subscriptionId
    });

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

router.delete("/alerts/:alertId", async (req, res, next) => {
  try {
    const alertId = requireNonEmptyString(req.params.alertId, "alertId");
    const acronisClient = new AcronisClient();
    const result = await acronisClient.dismissAlert(alertId);

    if (result === null || result === undefined) {
      return res.status(204).end();
    }

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/tasks", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const sinceHours = parseSinceHoursQuery(req.query.since_hours, 24);
    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      state: normalizeStringQuery(req.query.state),
      since_hours: sinceHours,
      limit: parseLimitQuery(req.query.limit)
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getTasksWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const items = await getTasks(filters);
    res.status(200).json({
      count: items.length,
      filters,
      items
    });
  } catch (error) {
    next(error);
  }
});

router.get("/activities", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const sinceHours = parseSinceHoursQuery(req.query.since_hours, 24);
    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      state: normalizeStringQuery(req.query.state),
      since_hours: sinceHours,
      limit: parseLimitQuery(req.query.limit)
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getActivitiesWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const items = await getActivities(filters);
    res.status(200).json({
      count: items.length,
      filters,
      items
    });
  } catch (error) {
    next(error);
  }
});

router.get("/backup-plans", async (req, res, next) => {
  try {
    const acronisClient = new AcronisClient();
    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      type: normalizeStringQuery(req.query.type)
    };

    const items = await acronisClient.listBackupPlans(filters);
    res.status(200).json({
      count: items.length,
      filters,
      items
    });
  } catch (error) {
    next(error);
  }
});

router.get("/devices/with-plans", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      online: parseBooleanQuery(req.query.online, "online"),
      hostname_like: normalizeStringQuery(req.query.hostname_like),
      os_family: normalizeStringQuery(req.query.os_family),
      include_hardware: parseBooleanQuery(req.query.include_hardware, "include_hardware") || false
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getDevicesWithPlansWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const items = await getDevicesWithPlans(filters);
    res.status(200).json({
      count: items.length,
      filters,
      items
    });
  } catch (error) {
    next(error);
  }
});

router.get("/devices/cyberfit", async (req, res, next) => {
  try {
    const scope = normalizeStringQuery(req.query.scope);
    const filters = {
      tenant_id: normalizeStringQuery(req.query.tenant_id),
      online: parseBooleanQuery(req.query.online, "online"),
      hostname_like: normalizeStringQuery(req.query.hostname_like)
    };

    if (scope === "all" && getInstanceCount() > 1) {
      const payload = await runOnAllInstances(
        (client, f) => getDevicesCyberfitScoreWithClient(client, f),
        filters
      );
      return res.status(200).json(payload);
    }

    const items = await getDevicesCyberfitScore(filters);
    res.status(200).json({ count: items.length, filters, items });
  } catch (error) {
    next(error);
  }
});

router.get("/tenants/:tenantId/usage", async (req, res, next) => {
  try {
    const tenantId = requireNonEmptyString(req.params.tenantId, "tenantId");
    const acronisClient = new AcronisClient();
    const payload = await acronisClient.getTenantUsage(tenantId);

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
