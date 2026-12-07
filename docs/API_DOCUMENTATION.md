# TURBOFETCH API Documentation

## 1. Control Plane REST API (`/api/v1`)

- `GET /api/v1/health` — Returns service health and confirms `fileProxyEnabled: false`.
- `GET /api/v1/bootstrap` — Returns `settings`, `devices`, `jobs`, and `history`.
- `POST /api/v1/inspect` — Validates URL scheme (`http:`/`https:`), performs DNS/IP SSRF blocking (private, loopback, link-local, metadata ranges), detects duplicate jobs, and infers protocol (`http`, `https`, `hls`, `dash`). Never fetches file bodies.
- `GET /api/v1/jobs` — Lists all download jobs ordered by `queue_position`.
- `POST /api/v1/jobs` — Registers a new download job (`url`, `filename`, `destination_dir`, `profile`, `execution_target`, `expected_sha256`, `scheduled_for`).
- `PATCH /api/v1/jobs/:id` — Updates job metrics (`status`, `downloaded_bytes`, `total_bytes`, `speed_bps`, `active_connections`, `actual_sha256`). Automatically logs terminal states to `download_history`.
- `POST /api/v1/jobs/:id/action` — Executes `pause | resume | cancel | retry | move_up | move_down`.
- `DELETE /api/v1/jobs/:id` — Removes a job record.
- `GET /api/v1/devices` / `POST /api/v1/devices` / `DELETE /api/v1/devices/:id` — Device pairing with one-time Bearer token issuance (stored as SHA-256 hash).
- `GET /api/v1/settings` / `PATCH /api/v1/settings` — Persists default profile (`max_speed` | `balanced`), directories, speed limits, scheduling, and endpoints.
- `GET /api/v1/analytics` — Aggregates transferred bytes, active speed, and profile/protocol breakdowns.
- `GET /api/v1/openapi.json` — Live OpenAPI 3.1 document.

## 2. WebSocket Stream (`/ws`)

Emits JSON envelopes: `{ "event": "job.created | job.updated | job.deleted | settings.updated | device.registered", "payload": {...}, "timestamp": "ISO-8601" }`.

## 3. Local Python Engine IPC (`http://127.0.0.1:47820`)

- `GET /health` — Confirms local `turbofetch-core` daemon readiness.
- `GET /jobs` — Lists local SQLite engine jobs and chunk states.
- `POST /jobs` — Starts multi-connection parallel Range download directly onto local disk.
- `POST /jobs/:id/pause | resume | cancel` — Controls local `asyncio` chunk workers.
