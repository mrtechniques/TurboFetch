# TURBOFETCH — System Architecture

**Tagline:** Download Faster. Go Further.  
**Core Invariant:** The central backend never proxies downloaded file payloads. Every transfer occurs directly between the origin URL and the user's local device engine.

## 1. Four-Component Modular Architecture

1. **TurboFetch Core (`engine/turbofetch_core/`)**
   - **Runtime:** Python 3.11+, `asyncio`, `aiohttp`/`httpx`, `sqlite3`, FFmpeg (optional for non-DRM HLS/DASH).
   - **Adaptive Controller (`adaptive_controller.py`):**
     - `Maximum Speed`: Adaptive `4–64` parallel HTTP Range connections, 512 KiB minimum chunk threshold, throughput-per-connection efficiency guard.
     - `Balanced`: Adaptive `4–16` connections, 1 MiB minimum chunk threshold, conservative CPU (65%) and RAM (75%) guards.
     - **Resilience:** Automatic backoff on HTTP `429` (`Retry-After`) and `503`, `Content-Range` strict byte-boundary verification, `ETag` and `Last-Modified` drift invalidation, and automatic single-stream fallback when `Accept-Ranges: bytes` is absent.
   - **Local State (`local_state.py`):** WAL-mode SQLite database tracking atomic chunk progress and SHA-256 verification.
   - **Local IPC (`ipc_server.py`):** Loopback-only (`127.0.0.1:47820`) HTTP JSON bridge for Flutter Desktop and the Web Dashboard.

2. **TurboFetch Server (`backend/turbofetch_server/` & `/server/`)**
   - **Hosted Target:** Instabox.sh Ubuntu VPS (FastAPI + SQLAlchemy PostgreSQL-ready / SQLite dev) and local Express + SQLite control plane (`server.ts`).
   - **Responsibilities:** Device pairing & SHA-256 hashed Bearer tokens, SSRF-protected URL policy validation, job metadata synchronization, queue ordering, user preferences, and WebSocket (`/ws`) live updates.

3. **TurboFetch Desktop (`clients/desktop/`)**
   - Flutter Windows shell spawning `python3 -m turbofetch_core.ipc_server` as a supervised child process over secure loopback IPC.

4. **TurboFetch Mobile (`clients/mobile/`)**
   - Flutter Android client invoking native Kotlin `TurboFetchForegroundService` and `WorkManager` via `MethodChannel` (`com.turbofetch.mobile/engine`) for persistent background notifications and battery-aware Balanced scheduling.

## 2. Project Folder Structure

```text
/
├── engine/turbofetch_core/      # Python 3 parallel HTTP Range download engine + tests
├── backend/turbofetch_server/   # Python FastAPI central sync server for Instabox.sh
├── clients/
│   ├── desktop/                 # Flutter Windows Desktop shell + IPC bridge
│   └── mobile/                  # Flutter + Kotlin Android ForegroundService scaffold
├── server/                      # Express + SQLite + WebSocket control plane modules
├── src/                         # React + TypeScript 12-screen Web Control Plane
└── docs/                        # Architecture, SQL DDL, API docs, Setup & Roadmap
```
