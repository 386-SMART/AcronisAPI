"use strict";

const axios = require("axios");
const dotenv = require("dotenv");

dotenv.config();

const MAX_RETRIES_5XX = 2;
const PAGE_LIMIT = 100;

function printUsage() {
  const lines = [
    "Usage:",
    "  npm run agents:list -- [options]",
    "",
    "Options:",
    "  --tenant_id <id>        Tenant ID filter (overrides ACRONIS_TENANT_ID)",
    "  --online <true|false>   Online filter",
    "  --hostname-like <text>  Hostname like filter",
    "  --hostname-hlike <text> Hostname hlike filter",
    "  --hostname-tlike <text> Hostname tlike filter",
    "  --os_family <value>     OS family filter",
    "  --include-hardware      Also fetch hardware_nodes and merge by agent_id",
    "  -h, --help              Show this help",
    "",
    "Env vars:",
    "  ACRONIS_HOST            Required. Example: eu2-cloud.acronis.com",
    "  ACRONIS_CLIENT_ID       Required",
    "  ACRONIS_CLIENT_SECRET   Required",
    "  ACRONIS_TENANT_ID       Optional default tenant filter"
  ];

  process.stdout.write(lines.join("\n") + "\n");
}

function normalizeBaseUrl(host) {
  if (!host || !host.trim()) {
    throw new Error("ACRONIS_HOST is required");
  }

  const trimmed = host.trim().replace(/\/$/, "");
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

function toBoolean(value, name) {
  const normalized = String(value).trim().toLowerCase();

  if (normalized === "true" || normalized === "1") {
    return true;
  }

  if (normalized === "false" || normalized === "0") {
    return false;
  }

  throw new Error(`Invalid boolean for ${name}: ${value}`);
}

function getEnv(name, required = true) {
  const value = process.env[name];

  if (required && (!value || !value.trim())) {
    throw new Error(`Missing required env var: ${name}`);
  }

  return value ? value.trim() : "";
}

function parseArgs(argv) {
  const args = {
    includeHardware: false,
    help: false,
    filters: {}
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (token === "-h" || token === "--help") {
      args.help = true;
      continue;
    }

    if (!token.startsWith("--")) {
      throw new Error(`Unknown argument: ${token}`);
    }

    let key;
    let value;
    const eqIndex = token.indexOf("=");

    if (eqIndex > -1) {
      key = token.slice(2, eqIndex);
      value = token.slice(eqIndex + 1);
    } else {
      key = token.slice(2);
    }

    const normalizedKey = key.replace(/-/g, "_");

    if (normalizedKey === "include_hardware") {
      args.includeHardware = true;
      continue;
    }

    if (value === undefined) {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`Missing value for --${key}`);
      }
      value = next;
      i += 1;
    }

    switch (normalizedKey) {
      case "tenant_id":
        args.filters.tenant_id = value;
        break;
      case "online":
        args.filters.online = toBoolean(value, "online");
        break;
      case "hostname":
      case "hostname_like":
        args.filters.hostname_like = value;
        break;
      case "hostname_hlike":
        args.filters.hostname_hlike = value;
        break;
      case "hostname_tlike":
        args.filters.hostname_tlike = value;
        break;
      case "os_family":
        args.filters.os_family = value;
        break;
      default:
        throw new Error(`Unknown option: --${key}`);
    }
  }

  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorMessage(error) {
  const data = error.response && error.response.data;

  if (!data) {
    return error.message;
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

async function requestWithRetry(requestFn, label) {
  let retries = 0;

  while (true) {
    try {
      return await requestFn();
    } catch (error) {
      const status = error.response && error.response.status;

      if (status === 401 || status === 403) {
        const authError = new Error(`Authentication/authorization failed (${status}) while trying to ${label}. ${extractErrorMessage(error)}`);
        authError.code = "AUTH_ERROR";
        throw authError;
      }

      if (status && status >= 500 && retries < MAX_RETRIES_5XX) {
        retries += 1;
        await sleep(300 * retries);
        continue;
      }

      throw error;
    }
  }
}

function extractItems(payload) {
  if (!payload || typeof payload !== "object") {
    return [];
  }

  if (Array.isArray(payload.items)) {
    return payload.items;
  }

  if (Array.isArray(payload.agents)) {
    return payload.agents;
  }

  if (Array.isArray(payload.hardware_nodes)) {
    return payload.hardware_nodes;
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

async function getAccessToken(baseUrl, clientId, clientSecret) {
  const encoded = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");

  const response = await requestWithRetry(
    () => axios.post(
      `${baseUrl}/api/2/idp/token`,
      "grant_type=client_credentials",
      {
        headers: {
          Authorization: `Basic ${encoded}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        timeout: 30000
      }
    ),
    "obtain access token"
  );

  const accessToken = response && response.data && response.data.access_token;
  if (!accessToken) {
    throw new Error("Token response did not include access_token");
  }

  return accessToken;
}

function buildAgentParams(filters, defaultTenantId, afterCursor) {
  const params = {
    limit: PAGE_LIMIT
  };

  const tenantId = filters.tenant_id || defaultTenantId;
  if (tenantId) {
    params.tenant_id = tenantId;
  }

  if (typeof filters.online === "boolean") {
    params.online = filters.online;
  }

  if (filters.hostname_like) {
    params.hostname = filters.hostname_like;
    params.hostname_like = filters.hostname_like;
  }

  if (filters.hostname_hlike) {
    params.hostname_hlike = filters.hostname_hlike;
  }

  if (filters.hostname_tlike) {
    params.hostname_tlike = filters.hostname_tlike;
  }

  if (filters.os_family) {
    params.os_family = filters.os_family;
  }

  if (afterCursor) {
    params.after = afterCursor;
  }

  return params;
}

async function listAllAgents(baseUrl, token, filters, defaultTenantId) {
  const headers = {
    Authorization: `Bearer ${token}`
  };

  const allAgents = [];
  let after = "";

  while (true) {
    const params = buildAgentParams(filters, defaultTenantId, after);

    const response = await requestWithRetry(
      () => axios.get(`${baseUrl}/api/agent_manager/v2/agents`, {
        headers,
        params,
        timeout: 30000
      }),
      "list agents"
    );

    const items = extractItems(response.data);
    allAgents.push(...items);

    const nextAfter = extractAfterCursor(response.data);
    if (!nextAfter || nextAfter === after) {
      break;
    }

    after = nextAfter;
  }

  return allAgents;
}

function buildHardwareParams(tenantId, afterCursor) {
  const params = {
    limit: PAGE_LIMIT
  };

  if (tenantId) {
    params.tenant_id = tenantId;
  }

  if (afterCursor) {
    params.after = afterCursor;
  }

  return params;
}

async function listAllHardwareNodes(baseUrl, token, tenantId) {
  const headers = {
    Authorization: `Bearer ${token}`
  };

  const allNodes = [];
  let after = "";

  while (true) {
    const params = buildHardwareParams(tenantId, after);

    const response = await requestWithRetry(
      () => axios.get(`${baseUrl}/api/agent_manager/v2/hardware_nodes`, {
        headers,
        params,
        timeout: 30000
      }),
      "list hardware nodes"
    );

    const items = extractItems(response.data);
    allNodes.push(...items);

    const nextAfter = extractAfterCursor(response.data);
    if (!nextAfter || nextAfter === after) {
      break;
    }

    after = nextAfter;
  }

  return allNodes;
}

function normalizeStorage(storage) {
  if (!storage) {
    return null;
  }

  if (Array.isArray(storage)) {
    return storage.map((item) => ({
      name: item && item.name ? item.name : null,
      type: item && item.type ? item.type : null,
      capacity: item && Object.prototype.hasOwnProperty.call(item, "capacity") ? item.capacity : null,
      available: item && Object.prototype.hasOwnProperty.call(item, "available") ? item.available : null
    }));
  }

  if (typeof storage === "object") {
    return storage;
  }

  return null;
}

function buildHardwareMap(nodes) {
  const map = new Map();

  for (const node of nodes) {
    const rawAgentId =
      (node && node.agent_id) ||
      (node && node.agent && node.agent.id) ||
      (node && node.agent && node.agent.agent_id) ||
      "";
    const agentId = rawAgentId ? String(rawAgentId) : "";

    if (!agentId) {
      continue;
    }

    map.set(agentId, {
      cpu: {
        cores:
          (node && node.cpu && Object.prototype.hasOwnProperty.call(node.cpu, "cores") && node.cpu.cores) ||
          (node && Object.prototype.hasOwnProperty.call(node, "cpu_cores") && node.cpu_cores) ||
          null
      },
      ram: {
        capacity:
          (node && node.ram && Object.prototype.hasOwnProperty.call(node.ram, "capacity") && node.ram.capacity) ||
          (node && Object.prototype.hasOwnProperty.call(node, "ram_capacity") && node.ram_capacity) ||
          null
      },
      storage: normalizeStorage((node && node.storage) || (node && node.disks) || null),
      serial_number:
        (node && node.serial_number) ||
        (node && node.bios && node.bios.serial_number) ||
        null
    });
  }

  return map;
}

function mapAgent(agent, hardwareMap) {
  const rawAgentId = (agent && agent.agent_id) || (agent && agent.id) || null;
  const agentId = rawAgentId !== null ? String(rawAgentId) : null;
  const output = {
    agent_id: agentId,
    hostname: (agent && agent.hostname) || null,
    tenant_id: (agent && agent.tenant_id) || (agent && agent.tenant && agent.tenant.id) || null,
    tenant_name: (agent && agent.tenant_name) || (agent && agent.tenant && agent.tenant.name) || null,
    online: typeof (agent && agent.online) === "boolean" ? agent.online : null,
    enabled: typeof (agent && agent.enabled) === "boolean" ? agent.enabled : null,
    platform: {
      family: (agent && agent.platform && agent.platform.family) || null,
      arch: (agent && agent.platform && agent.platform.arch) || null,
      name: (agent && agent.platform && agent.platform.name) || null
    },
    core_version: {
      current: (agent && agent.core_version && agent.core_version.current) || null
    }
  };

  if (!hardwareMap || !agentId || !hardwareMap.has(agentId)) {
    return output;
  }

  const hardware = hardwareMap.get(agentId);
  output.cpu = hardware.cpu;
  output.ram = hardware.ram;
  output.storage = hardware.storage;
  output.serial_number = hardware.serial_number;

  return output;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printUsage();
    return;
  }

  const baseUrl = normalizeBaseUrl(getEnv("ACRONIS_HOST", true));
  const clientId = getEnv("ACRONIS_CLIENT_ID", true);
  const clientSecret = getEnv("ACRONIS_CLIENT_SECRET", true);
  const defaultTenantId = getEnv("ACRONIS_TENANT_ID", false);

  const token = await getAccessToken(baseUrl, clientId, clientSecret);
  const agents = await listAllAgents(baseUrl, token, args.filters, defaultTenantId);

  let hardwareMap = null;
  if (args.includeHardware) {
    const tenantId = args.filters.tenant_id || defaultTenantId || "";
    const hardwareNodes = await listAllHardwareNodes(baseUrl, token, tenantId);
    hardwareMap = buildHardwareMap(hardwareNodes);
  }

  const result = agents.map((agent) => mapAgent(agent, hardwareMap));
  process.stdout.write(JSON.stringify(result, null, 2));
  process.stdout.write("\n");
}

main().catch((error) => {
  if (error && error.code === "AUTH_ERROR") {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
    return;
  }

  const status = error && error.response && error.response.status;
  const detail = extractErrorMessage(error);

  if (status) {
    process.stderr.write(`Request failed (${status}): ${detail}\n`);
  } else {
    process.stderr.write(`Error: ${detail}\n`);
  }

  process.exit(1);
});
