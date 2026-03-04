"use strict";

const { AcronisClient } = require("./acronisClient.service");
const { getDevicesProtection, getDevicesProtectionWithClient } = require("./devicesProtection.service");
const { normalizeKey, pickFirst } = require("../utils/helpers");

function extractPlanName(plan) {
  return pickFirst(plan, ["name", "display_name", "policy_name", "title"]) || null;
}

function buildPlansByName(plans) {
  const map = new Map();
  for (const plan of plans) {
    const name = extractPlanName(plan);
    if (name) {
      const key = normalizeKey(name);
      if (!map.has(key)) {
        map.set(key, plan);
      }
    }
  }
  return map;
}

async function getDevicesWithPlans(filters = {}) {
  const acronisClient = new AcronisClient();

  const [devices, rawPlans] = await Promise.all([
    getDevicesProtection({
      tenant_id: filters.tenant_id,
      online: filters.online,
      hostname_like: filters.hostname_like,
      os_family: filters.os_family,
      include_hardware: filters.include_hardware || false,
      include_attributes: false
    }),
    acronisClient.listBackupPlans({
      tenant_id: filters.tenant_id
    })
  ]);

  const plansByName = buildPlansByName(rawPlans);

  return devices.map((device) => {
    const protStatus = device.protection && device.protection.status;
    const planName = device.protection && device.protection.plan_name
      ? device.protection.plan_name
      : null;

    let plan = null;
    let plan_status;

    if (!planName) {
      // Distinguir: sin protección vs. tiene protección pero sin nombre de plan disponible
      if (!protStatus || protStatus === "not_protected") {
        plan_status = "no_plan";
      } else {
        plan_status = "plan_name_unavailable";
      }
    } else {
      const matched = plansByName.get(normalizeKey(planName));
      if (matched) {
        plan = matched;
        plan_status = "found";
      } else {
        plan_status = "not_found";
      }
    }

    return {
      ...device,
      plan,
      plan_status
    };
  });
}

async function getDevicesWithPlansWithClient(acronisClient, filters = {}) {
  const [devices, rawPlans] = await Promise.all([
    getDevicesProtectionWithClient(acronisClient, {
      tenant_id: filters.tenant_id,
      online: filters.online,
      hostname_like: filters.hostname_like,
      os_family: filters.os_family,
      include_hardware: filters.include_hardware || false,
      include_attributes: false
    }),
    acronisClient.listBackupPlans({
      tenant_id: filters.tenant_id
    })
  ]);

  const plansByName = buildPlansByName(rawPlans);

  return devices.map((device) => {
    const protStatus = device.protection && device.protection.status;
    const planName = device.protection && device.protection.plan_name
      ? device.protection.plan_name
      : null;

    let plan = null;
    let plan_status;

    if (!planName) {
      if (!protStatus || protStatus === "not_protected") {
        plan_status = "no_plan";
      } else {
        plan_status = "plan_name_unavailable";
      }
    } else {
      const matched = plansByName.get(normalizeKey(planName));
      if (matched) {
        plan = matched;
        plan_status = "found";
      } else {
        plan_status = "not_found";
      }
    }

    return {
      ...device,
      plan,
      plan_status
    };
  });
}

module.exports = { getDevicesWithPlans, getDevicesWithPlansWithClient };
