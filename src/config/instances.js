"use strict";

function readInstancesFromEnv() {
  const instances = [];

  // Leer instancias numeradas: ACRONIS_INSTANCE_1_*, ACRONIS_INSTANCE_2_*, etc.
  let i = 1;
  while (true) {
    const host = process.env[`ACRONIS_INSTANCE_${i}_HOST`];
    const clientId = process.env[`ACRONIS_INSTANCE_${i}_CLIENT_ID`];
    const clientSecret = process.env[`ACRONIS_INSTANCE_${i}_CLIENT_SECRET`];
    const label = process.env[`ACRONIS_INSTANCE_${i}_LABEL`] || `Instance ${i}`;

    if (!host || !clientId || !clientSecret) {
      break; // No hay más instancias configuradas
    }

    instances.push({
      index: i,
      label,
      host: host.trim(),
      clientId: clientId.trim(),
      clientSecret: clientSecret.trim()
    });

    i++;
  }

  // Fallback: si no hay instancias numeradas, usar las variables originales
  if (instances.length === 0) {
    const host = process.env.ACRONIS_HOST;
    const clientId = process.env.ACRONIS_CLIENT_ID;
    const clientSecret = process.env.ACRONIS_CLIENT_SECRET;

    if (host && clientId && clientSecret) {
      instances.push({
        index: 1,
        label: "Default",
        host: host.trim(),
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim()
      });
    }
  }

  return instances;
}

// Las instancias se cargan una sola vez al arrancar el servidor
const INSTANCES = readInstancesFromEnv();

function getInstances() {
  return INSTANCES;
}

function getInstanceCount() {
  return INSTANCES.length;
}

module.exports = { getInstances, getInstanceCount };
