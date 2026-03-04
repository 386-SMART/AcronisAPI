"use strict";

const { AcronisClient } = require("./acronisClient.service");
const { normalizeKey, normalizeHostname, getByPath, pickFirst } = require("../utils/helpers");

function createEmptyProtection() {
  return {
    label: "UNKNOWN",
    status: null,
    plan_name: null,
    last_run: null,
    last_success_run: null,
    policy_type: null
  };
}

function mapPlanName(names) {
  if (Array.isArray(names)) {
    return names[0] || null;
  }

  return names || null;
}

function mapResourceStatusItem(item) {
  const aggregate = (item && item.aggregate) || {};
  const context = (item && item.context) || {};
  const policies = item && Array.isArray(item.policies) ? item.policies : [];

  // Priorizar política de backup sobre políticas de seguridad
  const backupPolicy = policies.find(
    (p) =>
      p &&
      p.type &&
      (p.type.includes("backup") ||
        p.type === "policy.backup.machine" ||
        p.type === "policy.backup.files" ||
        p.type === "policy.backup.disks")
  ) || null;
  const firstPolicy = backupPolicy || (policies.length > 0 ? policies[0] : null);

  // Buscar plan_name en múltiples lugares porque Acronis no siempre lo pone en aggregate.names
  const planName =
    mapPlanName(aggregate.names) ||
    aggregate.policy_name ||
    context.policy_name ||
    context.plan_name ||
    (firstPolicy && (firstPolicy.name || firstPolicy.plan_name)) ||
    null;

  return {
    raw: item,
    status: aggregate.status ?? null,
    plan_name: planName,
    policy_type: firstPolicy ? firstPolicy.type ?? null : null,
    last_run: firstPolicy ? firstPolicy.last_run ?? null : null,
    last_success_run: firstPolicy ? firstPolicy.last_success_run ?? null : null
  };
}

function deriveLabel(status) {
  if (!status || status === "not_protected") {
    return "NOT_PROTECTED";
  }
  if (status === "ok" || status === "success" || status === "running") {
    return "PROTECTED";
  }
  // critical, error, warning, idle → tiene protección pero con problemas
  return "PROTECTED_WITH_ISSUES";
}

function mapProtection(mappedStatus) {
  if (!mappedStatus) {
    return createEmptyProtection();
  }

  const status = mappedStatus.status || null;
  const label = deriveLabel(status);

  return {
    label,
    status,
    plan_name: mappedStatus.plan_name ?? null,
    last_run: mappedStatus.last_run ?? null,
    last_success_run: mappedStatus.last_success_run ?? null,
    policy_type: mappedStatus.policy_type ?? null
  };
}

function scoreMappedStatus(mappedStatus) {
  const values = [
    mappedStatus.status,
    mappedStatus.plan_name,
    mappedStatus.policy_type,
    mappedStatus.last_run,
    mappedStatus.last_success_run
  ];
  return values.filter((value) => value !== null && value !== "").length;
}

function upsertStatus(map, key, mappedStatus) {
  if (!key) {
    return;
  }

  const existing = map.get(key);
  if (!existing) {
    map.set(key, mappedStatus);
    return;
  }

  if (scoreMappedStatus(mappedStatus) > scoreMappedStatus(existing)) {
    map.set(key, mappedStatus);
  }
}

function buildStatusMaps(resourceStatuses) {
  const byHostname = new Map();
  const bySerial = new Map();

  for (const item of resourceStatuses) {
    const mappedStatus = mapResourceStatusItem(item);
    const contextName = pickFirst(item, ["context.name"]);
    const contextUserDefinedName = pickFirst(item, ["context.user_defined_name"]);
    const serialNumber = pickFirst(item, [
      "serial_number",
      "context.serial_number",
      "context.machine_serial_number",
      "attributes.serial_number"
    ]);

    const hostnameKeys = [
      normalizeHostname(contextName),
      normalizeHostname(contextUserDefinedName)
    ];
    for (const key of hostnameKeys) {
      upsertStatus(byHostname, key, mappedStatus);
    }

    upsertStatus(bySerial, normalizeKey(serialNumber), mappedStatus);
  }

  return { byHostname, bySerial };
}

function normalizeSerialNumber(value) {
  if (value === undefined || value === null) {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized : null;
}

function mapHardwareNode(node) {
  const serialNumber = pickFirst(node, [
    "serial_number",
    "bios.serial_number",
    "system.serial_number"
  ]);

  return {
    node_id: pickFirst(node, ["id"]),
    serial_number: normalizeSerialNumber(serialNumber),
    cpu: pickFirst(node, ["cpu"]) || null,
    ram: pickFirst(node, ["ram"]) || null,
    storage: pickFirst(node, ["storage"]) || null
  };
}

function scoreHardwareNode(hardware) {
  let score = 0;
  if (hardware.serial_number) {
    score += 2;
  }
  if (hardware.cpu) {
    score += 1;
  }
  if (hardware.ram) {
    score += 1;
  }
  if (hardware.storage) {
    score += 1;
  }
  return score;
}

function buildHardwareByAgentId(hardwareNodes) {
  const hardwareByAgentId = new Map();

  for (const node of hardwareNodes) {
    const rawAgentId = pickFirst(node, ["agent_id", "agent.id", "agent.agent_id"]);
    if (!rawAgentId) {
      continue;
    }

    const agentId = String(rawAgentId);
    const mappedHardware = mapHardwareNode(node);
    const existing = hardwareByAgentId.get(agentId);

    if (!existing || scoreHardwareNode(mappedHardware) > scoreHardwareNode(existing)) {
      hardwareByAgentId.set(agentId, mappedHardware);
    }
  }

  return hardwareByAgentId;
}

function buildSerialByAgentId(hardwareByAgentId) {
  const serialByAgentId = new Map();

  for (const [agentId, hardware] of hardwareByAgentId.entries()) {
    if (!hardware.serial_number) {
      continue;
    }

    serialByAgentId.set(agentId, hardware.serial_number);
  }

  return serialByAgentId;
}

function toBooleanOrNull(value) {
  return typeof value === "boolean" ? value : null;
}

function mapAgent(agent, matchedStatus, hardwareByAgentId, includeHardware) {
  const rawAgentId = pickFirst(agent, ["agent_id", "id"]);
  const agentId = rawAgentId !== null ? String(rawAgentId) : null;
  const mappedAgent = {
    agent_id: agentId,
    hostname: pickFirst(agent, ["hostname"]),
    tenant_id: pickFirst(agent, ["tenant_id", "tenant.id"]),
    online: toBooleanOrNull(pickFirst(agent, ["online"])),
    enabled: toBooleanOrNull(pickFirst(agent, ["enabled"])),
    platform: pickFirst(agent, ["platform"]),
    core_version: {
      current: pickFirst(agent, ["core_version.current"])
    },
    protection: mapProtection(matchedStatus)
  };

  if (!includeHardware) {
    return mappedAgent;
  }

  const hardware = (agentId && hardwareByAgentId && hardwareByAgentId.get(agentId)) || null;
  mappedAgent.hardware = {
    node_id: hardware ? hardware.node_id : null,
    serial_number: hardware ? hardware.serial_number : null,
    cpu: hardware ? hardware.cpu : null,
    ram: hardware ? hardware.ram : null,
    storage: hardware ? hardware.storage : null
  };

  return mappedAgent;
}

function selectStatusForAgent(agent, maps, options) {
  const hostname = pickFirst(agent, ["hostname"]);
  const hostnameKey = normalizeHostname(hostname);

  if (hostnameKey && maps.byHostname.has(hostnameKey)) {
    return maps.byHostname.get(hostnameKey);
  }

  if (!options.useSerialFallback) {
    return null;
  }

  const rawAgentId = pickFirst(agent, ["agent_id", "id"]);
  if (rawAgentId === null || rawAgentId === undefined) {
    return null;
  }

  const serialNumber = options.serialByAgentId.get(String(rawAgentId));
  const serialKey = normalizeKey(serialNumber);
  if (!serialKey) {
    return null;
  }

  return maps.bySerial.get(serialKey) || null;
}

function filterStatusesByTenant(resourceStatuses, tenantId) {
  if (!tenantId) {
    return resourceStatuses;
  }

  return resourceStatuses.filter((item) => {
    const statusTenantId = pickFirst(item, ["context.tenant_id"]);
    return statusTenantId === tenantId;
  });
}

async function getDevicesProtection(filters = {}) {
  const acronisClient = new AcronisClient();
  const tenantId = filters.tenant_id || "";
  const includeHardware = Boolean(filters.include_hardware);
  const includeAttributes = Boolean(filters.include_attributes);

  const [agents, resourceStatusesRaw, hardwareNodes] = await Promise.all([
    acronisClient.listAgents({
      ...filters,
      tenant_id: tenantId
    }),
    acronisClient.listResourceStatuses({
      include_attributes: includeAttributes
    }),
    includeHardware
      ? acronisClient.listHardwareNodes({
        tenant_id: tenantId
      })
      : Promise.resolve([])
  ]);

  const resourceStatuses = filterStatusesByTenant(resourceStatusesRaw, tenantId);
  const maps = buildStatusMaps(resourceStatuses);
  const hardwareByAgentId = includeHardware ? buildHardwareByAgentId(hardwareNodes) : new Map();
  const serialByAgentId = includeHardware ? buildSerialByAgentId(hardwareByAgentId) : new Map();
  const useSerialFallback = includeHardware && includeAttributes;

  return agents.map((agent) => {
    const matchedStatus = selectStatusForAgent(agent, maps, {
      serialByAgentId,
      useSerialFallback
    });

    return mapAgent(agent, matchedStatus, hardwareByAgentId, includeHardware);
  });
}

async function getDeviceSerials(filters = {}) {
  const acronisClient = new AcronisClient();
  const tenantId = filters.tenant_id || "";

  const [agents, hardwareNodes] = await Promise.all([
    acronisClient.listAgents({
      tenant_id: tenantId,
      hostname_like: filters.hostname_like || ""
    }),
    acronisClient.listHardwareNodes({
      tenant_id: tenantId
    })
  ]);

  const hardwareByAgentId = buildHardwareByAgentId(hardwareNodes);

  return agents.map((agent) => {
    const rawAgentId = pickFirst(agent, ["agent_id", "id"]);
    const agentId = rawAgentId !== null ? String(rawAgentId) : null;
    const hardware = (agentId && hardwareByAgentId.get(agentId)) || null;

    return {
      agent_id: agentId,
      hostname: pickFirst(agent, ["hostname"]),
      tenant_id: pickFirst(agent, ["tenant_id", "tenant.id"]),
      serial_number: hardware ? hardware.serial_number : null
    };
  });
}

async function getRawResourceStatuses(filters = {}) {
  const acronisClient = new AcronisClient();
  const includeAttributes = Boolean(filters.include_attributes);
  const tenantId = filters.tenant_id || "";

  const rawResponse = await acronisClient.getResourceStatusesRaw({
    include_attributes: includeAttributes
  });

  if (!tenantId) {
    return rawResponse;
  }

  const tenantFilter = (item) => pickFirst(item, ["context.tenant_id"]) === tenantId;

  if (Array.isArray(rawResponse && rawResponse.items)) {
    return {
      ...rawResponse,
      items: rawResponse.items.filter(tenantFilter)
    };
  }

  if (Array.isArray(rawResponse && rawResponse.resource_statuses)) {
    return {
      ...rawResponse,
      resource_statuses: rawResponse.resource_statuses.filter(tenantFilter)
    };
  }

  if (Array.isArray(rawResponse && rawResponse.data)) {
    return {
      ...rawResponse,
      data: rawResponse.data.filter(tenantFilter)
    };
  }

  return rawResponse;
}

async function getDevicesProtectionWithClient(acronisClient, filters = {}) {
  const tenantId = filters.tenant_id || "";
  const includeHardware = Boolean(filters.include_hardware);
  const includeAttributes = Boolean(filters.include_attributes);

  const [agents, resourceStatusesRaw, hardwareNodes] = await Promise.all([
    acronisClient.listAgents({ ...filters, tenant_id: tenantId }),
    acronisClient.listResourceStatuses({ include_attributes: includeAttributes }),
    includeHardware
      ? acronisClient.listHardwareNodes({ tenant_id: tenantId })
      : Promise.resolve([])
  ]);

  const resourceStatuses = filterStatusesByTenant(resourceStatusesRaw, tenantId);
  const maps = buildStatusMaps(resourceStatuses);
  const hardwareByAgentId = includeHardware ? buildHardwareByAgentId(hardwareNodes) : new Map();
  const serialByAgentId = includeHardware ? buildSerialByAgentId(hardwareByAgentId) : new Map();
  const useSerialFallback = includeHardware && includeAttributes;

  return agents.map((agent) => {
    const matchedStatus = selectStatusForAgent(agent, maps, { serialByAgentId, useSerialFallback });
    return mapAgent(agent, matchedStatus, hardwareByAgentId, includeHardware);
  });
}

module.exports = {
  getDevicesProtection,
  getRawResourceStatuses,
  getDeviceSerials,
  getDevicesProtectionWithClient,
  mapProtection,
  mapResourceStatusItem,
  filterStatusesByTenant
};
