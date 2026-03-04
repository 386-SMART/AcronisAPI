# Acronis API (Express)

Node.js + Express API for Acronis agents, protection, hardware, alerts and events.

## Requirements

- Node.js 18+
- `.env`:

```env
ACRONIS_HOST=us5-cloud.acronis.com
ACRONIS_CLIENT_ID=...
ACRONIS_CLIENT_SECRET=...
PORT=3003
```

## Run

```bash
npm install
npm start
```

## Endpoints

- `GET /health`
- `GET /api/acronis/devices/protection`
- `GET /api/acronis/devices/serials`
- `GET /api/acronis/tenants/raw`
- `GET /api/acronis/resource-statuses/raw`
- `GET /api/acronis/alerts`
- `GET /api/acronis/alerts/raw`
- `DELETE /api/acronis/alerts/:alertId`
- `GET /api/acronis/event-subscriptions`
- `POST /api/acronis/event-subscriptions`
- `GET /api/acronis/events`
- `GET /api/acronis/events/raw`
- `GET /api/acronis/devices/monitoring-widgets`
- `GET /api/acronis/tasks`
- `GET /api/acronis/activities`
- `GET /api/acronis/backup-plans`
- `GET /api/acronis/tenants/:tenantId/usage`
- `GET /api/acronis/devices/with-plans`

## Event Subscriptions Flow (Postman)

1. List subscriptions:

`GET {{baseUrl}}/api/acronis/event-subscriptions?tenant_id=4114480&limit=5`

2. If empty, create one:

`POST {{baseUrl}}/api/acronis/event-subscriptions`

Body (JSON):

```json
{
  "tenant_id": "4114480",
  "types": ["alert.raised"],
  "destination": null
}
```

3. Use returned `subscription_id` to read events:

`GET {{baseUrl}}/api/acronis/events/raw?subscription_id=YOUR_SUBSCRIPTION_ID&limit=5`

## Tenants Raw (Postman)

`GET {{baseUrl}}/api/acronis/tenants/raw?limit=10`

Opcional:
- `tenant_id` (se envia como `id` al upstream)
- `parent_id`

## Important query params

- `/api/acronis/event-subscriptions`:
  - `tenant_id` (optional)
  - `limit` (optional)
- `/api/acronis/events`:
  - `subscription_id` (required)
  - `tenant_id` (optional)
  - `hostname_like` (optional)
  - `since_hours` (optional, default `24`)
- `/api/acronis/events/raw`:
  - `subscription_id` (required)
  - `limit` (optional)
- `/api/acronis/alerts/raw`:
  - `tenant_id` (optional)
  - `limit` (optional)

## Dismiss Alert

`DELETE {{baseUrl}}/api/acronis/alerts/:alertId`

- Retorna `204 No Content` si el upstream no devuelve body.
- Retorna `200` con el body del upstream si lo hay.
- Intenta `DELETE /api/alert_manager/v1/alerts/{alertId}` primero; si falla con `405` usa `POST .../dismiss` como fallback.

## Tasks & Activities

`GET {{baseUrl}}/api/acronis/tasks`

Query params:
- `tenant_id` (optional)
- `state` (optional) — p.ej. `running`, `completed`, `failed`, `cancelled`
- `since_hours` (optional, default `24`)
- `limit` (optional)

`GET {{baseUrl}}/api/acronis/activities`

Query params:
- `tenant_id` (optional)
- `state` (optional)
- `since_hours` (optional, default `24`)
- `limit` (optional)

## Backup Plans

`GET {{baseUrl}}/api/acronis/backup-plans`

Query params:
- `tenant_id` (optional)
- `type` (optional) — tipo de política enviado directamente al upstream

## Devices with Plans

`GET {{baseUrl}}/api/acronis/devices/with-plans`

Combina cada dispositivo con su plan de backup completo. Carga en paralelo los agentes y las políticas, cruza por nombre de plan y agrega el campo `plan` y `plan_status` a cada dispositivo.

Query params:
- `tenant_id` (optional)
- `online` (optional) — `true` / `false`
- `hostname_like` (optional)
- `os_family` (optional)
- `include_hardware` (optional) — incluye serial, CPU, RAM, storage

Respuesta por dispositivo:
```json
{
  "agent_id": "...",
  "hostname": "servidor01",
  "protection": { "plan_name": "Daily Backup", ... },
  "plan": { "id": "...", "name": "Daily Backup", "type": "...", ... },
  "plan_status": "found"
}
```

Valores de `plan_status`:
- `found` — plan encontrado y adjuntado en `plan`
- `not_found` — el dispositivo tiene nombre de plan pero no coincide con ningún plan disponible
- `no_plan` — el dispositivo no tiene plan asignado (`plan` será `null`)

## Tenant Usage

`GET {{baseUrl}}/api/acronis/tenants/:tenantId/usage`

Path param:
- `tenantId` (required)

## JSON errors

```json
{
  "error": {
    "status": 400,
    "message": "\"subscription_id\" is required"
  }
}
```
