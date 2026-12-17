# TURBOFETCH Browser Extension Protocol (Chrome & Microsoft Edge)

Both Google Chrome (`chrome://extensions`) and Microsoft Edge (`edge://extensions`) load this Manifest V3 package directly with identical behavior.

## Least-Privilege Permissions
- `downloads`: Observe `chrome.downloads.onCreated` only when interception is enabled, and cancel native download only after TurboFetch accepts the handoff.
- `storage`: Persist extension preferences, deduplication window, and offline pending handoffs locally in `chrome.storage.local`.
- `contextMenus`: Provide *"Download with TURBOFETCH"* right-click action for links/media.
- `alarms`: Trigger periodic reconnection checks (`turbofetch-reconnect`) so pending handoffs recover automatically when TurboFetch Desktop restarts.
- `cookies` (optional): Requested only if the user explicitly enables **Forward authorized site cookies** in the extension popup. Cookies are read solely for the active download URL at handoff time and are never persisted or logged.

## Local IPC Handshake
- Endpoint: `http://127.0.0.1:47820` (loopback only, verified against `isSafeLocalIpcUrl`).
- Auth: `Authorization: Bearer <TURBOFETCH_IPC_TOKEN>`.
- Health Check: `GET /health` -> `200 { "engine": "turbofetch-core", "status": "ready" }`.
- Duplicate Check: `GET /jobs` -> avoids re-queuing URLs already active/queued/paused.
- Enqueue: `POST /jobs` with `{ url, filename, profile, source: "browser_extension", headers? }`.
- Fallback: If the local IPC daemon is stopped during an ordinary `downloads.onCreated` interception and no `controlPlaneUrl` is configured, TurboFetch does **not** cancel the browser download so ordinary downloads never break. Right-click context-menu handoffs made while Desktop is offline are queued in `pendingHandoffs` and automatically re-dispatched when Desktop restarts.
