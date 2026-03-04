"use strict";

const { AcronisClient } = require("./acronisClient.service");
const { getInstances } = require("../config/instances");

/**
 * Ejecuta serviceFn contra todas las instancias configuradas en paralelo.
 * serviceFn recibe (acronisClient, filters) y debe retornar un array de items.
 *
 * Retorna:
 * {
 *   total: number,
 *   instances_queried: number,
 *   instances_failed: number,
 *   results: [
 *     {
 *       instance_index: 1,
 *       instance_label: "Consola Principal",
 *       instance_host: "eu2-cloud.acronis.com",
 *       count: number,
 *       items: [...],
 *       error: null
 *     },
 *     ...
 *   ],
 *   items: [...todos los items de todas las instancias combinados, con _instance agregado]
 * }
 */
async function runOnAllInstances(serviceFn, filters = {}) {
  const instances = getInstances();

  if (instances.length === 0) {
    throw new Error("No Acronis instances configured");
  }

  // Ejecutar en paralelo contra todas las instancias
  const settled = await Promise.allSettled(
    instances.map(async (inst) => {
      const client = new AcronisClient({
        host: inst.host,
        clientId: inst.clientId,
        clientSecret: inst.clientSecret
      });

      const items = await serviceFn(client, filters);
      return { instance: inst, items };
    })
  );

  // Combinar resultados
  const results = [];
  const allItems = [];
  let instancesFailed = 0;

  for (let i = 0; i < settled.length; i++) {
    const inst = instances[i];
    const outcome = settled[i];

    if (outcome.status === "fulfilled") {
      const items = outcome.value.items;

      // Agregar _instance a cada item para saber de dónde viene
      const taggedItems = items.map((item) => ({
        ...item,
        _instance: {
          index: inst.index,
          label: inst.label,
          host: inst.host
        }
      }));

      allItems.push(...taggedItems);
      results.push({
        instance_index: inst.index,
        instance_label: inst.label,
        instance_host: inst.host,
        count: items.length,
        items: taggedItems,
        error: null
      });
    } else {
      instancesFailed++;
      results.push({
        instance_index: inst.index,
        instance_label: inst.label,
        instance_host: inst.host,
        count: 0,
        items: [],
        error: outcome.reason ? String(outcome.reason.message || outcome.reason) : "Unknown error"
      });
    }
  }

  return {
    total: allItems.length,
    instances_queried: instances.length,
    instances_failed: instancesFailed,
    results,
    items: allItems
  };
}

module.exports = { runOnAllInstances };
