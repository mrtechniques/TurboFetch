# TURBOFETCH API Documentation

## 1. Control Plane REST API (`/api/v1`)

- `GET /api/v1/health` — Returns service health and confirms `fileProxyEnabled: false`.
- `GET /api/v1/bootstrap` — Returns `settings`, `devices`, `jobs`, `chunksByJob`, `eventsByJob`, `samplesByJob`, and `history`.
- `POST /api/v1/inspect` — Validates URL scheme (`http:`/`https:`), performs DNS/IP SSRF blocking (private, loopback, link-local, metadata ranges), detects duplicate jobs, and infers protocol (`http`, `https`, `hls`, `dash`). Never fetches file bodies.
- `GET /api/v1/jobs` — Lists all download jobs ordered by `queue_position`, grouped chunks, events, and speed samples.
- `POST /api/v1/jobs` — Registers a new download job (`url`, `filename`, `destination_dir`, `profile`, `chunk_mode`, `requested_chunks`, `chunk_size_mode`, `manual_chunk_size_kb`, `max_retries`, `connection_timeout_seconds`, `speed_limit_kbps`, `auto_adjust_connections`, `execution_target`, `expected_sha256`, `scheduled_for`).
- `PATCH /api/v1/jobs/:id` — Updates job metrics (`status`, `downloaded_bytes`, `total_bytes`, `speed_bps`, `average_speed_bps`, `peak_speed_bps`, `active_elapsed_seconds`, `wall_clock_seconds`, `verification_duration_seconds`, `verification_status`, `active_connections`, `actual_sha256`, `chunks`). Automatically logs terminal states to `download_history`.
- `PATCH /api/v1/jobs/:id/config` — Safely updates chunk/connection parameters for active or queued downloads without invalidating completed chunks.
- `POST /api/v1/jobs/:id/chunks/retry` — Queues failed chunks for independent retry.
- `POST /api/v1/jobs/:id/action` — Executes `pause | resume | cancel | retry | restart | move_up | move_down`.
- `POST /api/v1/jobs/reorder` — Persists drag-and-drop `orderedIds` queue positions.
- `POST /api/v1/queue/action` — Executes queue-wide `pause_queue | resume_queue | clear_completed | clear_failed`.
- `POST /api/v1/jobs/:id/duplicate-resolve` — Resolves duplicate conflict (`skip | rename | replace | keep_both`).
- `POST /api/v1/jobs/:id/undo-organize` — Reverses an automatic file move and logs reversal.
- `DELETE /api/v1/jobs/:id` — Removes a job record.
- `GET /api/v1/devices` / `POST /api/v1/devices` / `DELETE /api/v1/devices/:id` — Device pairing with one-time Bearer token issuance (stored as SHA-256 hash).
- `GET /api/v1/settings` / `PATCH /api/v1/settings` — Persists default profile (`max_speed` | `balanced`), chunk mode (`automatic` | `manual`), queue limits, bandwidth allocation & schedules, Android network flags, file organization rules, and theme settings.
- `GET /api/v1/bandwidth/history` — Returns historical bandwidth telemetry samples.
- `GET /api/v1/organization/history` — Returns file organization move log entries.
- `GET /api/v1/sync/snapshot` / `POST /api/v1/sync/merge` — Portable cross-device settings and queue synchronization with timestamp conflict protection.
- `GET /api/v1/analytics` — Aggregates transferred bytes, active/peak speed, historical statistics, and profile/protocol breakdowns.
- `GET /api/v1/openapi.json` — Live OpenAPI 3.1 document.

## 2. WebSocket Stream (`/ws`)

Emits JSON envelopes: `{ "event": "job.created | job.updated | job.deleted | queue.reordered | queue.action | settings.updated | sync.merged | device.registered", "payload": {...}, "timestamp": "ISO-8601" }`.

## 3. Local Python Engine IPC (`http://127.0.0.1:47820`)

- `GET /health` — Confirms local `turbofetch-core` daemon readiness.
- `GET /jobs` — Lists local SQLite engine jobs and 8-state chunk records.
- `POST /jobs` — Starts multi-connection parallel Range download directly onto local disk with queue priority, bandwidth throttling, and post-verification file organization.
- `POST /jobs/reorder` — Persists queue ordering in the local engine.
- `POST /queue/action` — Pauses or resumes the queue or clears completed/failed jobs locally.
- `GET /bandwidth` — Returns real-time token bucket metrics and effective schedule state.
- `GET /organization/history` — Lists local file moves with undo support.
- `POST /jobs/:id/duplicate-resolve` / `POST /jobs/:id/undo-organize` — Resolves local file conflicts or restores moved files.
- `PATCH /jobs/:id/config` — Applies safe runtime configuration changes without altering existing chunk boundaries.
- `POST /jobs/:id/pause | resume | cancel | restart | retry-chunks` — Controls local `asyncio` chunk workers.

