# TURBOFETCH

**Download Faster. Go Further.**

TURBOFETCH is a cross-platform, high-speed download manager engineered around **direct-to-device transport**—files stream directly from origin servers to your device without ever proxying payloads through the central synchronization server.

---

## Core Architecture

1. **TurboFetch Core (`engine/turbofetch_core/`)**  
   Asynchronous Python 3 + `aiohttp` + SQLite download engine executing parallel HTTP `Range` requests, offset-locked disk I/O (`os.pwrite` + `os.fsync`), adaptive concurrency control, and container/checksum verification.
2. **TurboFetch Control Plane & Sync Server (`server/` & `backend/turbofetch_server/`)**  
   Express + WebSocket control plane (Node.js/SQLite) and FastAPI production server (`backend/turbofetch_server/`) handling operator/device authentication, SSRF-guarded URL inspection, queue synchronization, and live telemetry.
3. **Web Control Plane & Browser Stream Engine (`src/`)**  
   React + Tailwind CSS dashboard featuring Light, Dark, and System themes, per-chunk live monitoring, connection controls, and a resumable browser Fetch engine when no local Python daemon is running.
4. **Desktop & Mobile Clients (`clients/`)**  
   Flutter Desktop shell (`127.0.0.1:47820` loopback IPC) and Flutter/Kotlin Android `ForegroundService` + `WorkManager` client references.

---

## Key Capabilities

### 1. High-Speed Parallel Chunk Engine
- **Automatic Mode**:
  - **Maximum Speed**: Dynamically scales between **4–64 parallel connections** based on RTT, per-connection throughput, server limits (`HTTP 429/503`), and system load.
  - **Balanced**: Dynamically scales between **4–16 parallel connections** for foreground work or battery efficiency.
- **Manual Mode**: Full slider, numeric input, and preset control from **1 to 64 connections** plus automatic or manual chunk sizing, retry limits, timeouts, and bandwidth caps.
- **HEAD + Range `bytes=0-0` Fallback Probe**: Detects byte-range support and exact `Content-Length` even on CDNs that block `HEAD` or omit `Accept-Ranges`.
- **High-Throughput Disk Writes**: Uses 256 KiB async reads and positional offset writes (`os.pwrite` with persistent file handles) flushed with `os.fsync()` prior to finalization.

### 2. True Resume & Network-Switch Recovery
- **Persistent Byte-Offset Tracking**: Every chunk persists `start_byte`, `end_byte`, `downloaded_bytes`, status (`PENDING`, `CONNECTING`, `DOWNLOADING`, `RETRYING`, `PAUSED`, `COMPLETED`, `FAILED`, `CANCELLED`), and retry error logs in SQLite.
- **Network Switch & Interface Recovery**:
  - Detects socket drops, DNS transitions, and Wi-Fi ↔ Cellular/VPN switches.
  - Waits cleanly for connectivity recovery without burning HTTP retry counts while offline, then **rebuilds a fresh HTTP session (`TCPConnector` + DNS cache)** so traffic binds to the new network interface immediately.
  - Browser transfers listen to `online` and `navigator.connection` `change` events and resume mid-stream via `Range: bytes=<offset>-` + `If-Range`.
- **Safe Resume Validation**: Verifies `ETag` / `Last-Modified` via `If-Range` and validates `HTTP 206 Content-Range` headers before writing any resumed byte so mismatched server files are never spliced together.
- **Independent Chunk Retry**: Failed chunks can be retried individually without discarding already-completed chunks.

### 3. Guaranteed Playable & Intact Downloads (Media & Container Verification)
Before promoting a `.turbofetch.part` file to its final destination, the verifier runs strict structural and cryptographic checks so corrupted or incomplete media files never crash players:
- **Size & Contiguous Coverage**: Confirms exact byte size and gap-free, non-overlapping chunk alignment from byte `0` to `total_bytes - 1`.
- **HTML Spoof Rejection**: Rejects `text/html` error, login, or CAPTCHA pages returned by origin servers for binary or media extensions (`.mp4`, `.mkv`, `.zip`, `.pdf`, etc.).
- **Video & Container Integrity**:
  - **MP4 / M4V / MOV**: Walks ISO BMFF atoms (`ftyp`, `mdat`, `moov`) to confirm valid box sizes, boundary alignment, and complete `moov` playback/seek index.
  - **MKV / WebM**: Verifies EBML signature (`1A 45 DF A3`).
  - **AVI / WAV**: Verifies `RIFF` header and declared payload size.
  - **MPEG-TS / FLV**: Verifies `0x47` sync alignment and `FLV` header.
  - **ZIP / APK & PDF**: Verifies central directory (`PK\x05\x06`) and `%%EOF` trailers.
- **SHA-256 Verification**: Computes local SHA-256 on every download and validates against any user-supplied expected SHA-256 digest before finalizing.

### 4. Optional Clipboard & Browser Download Capture (User-Controlled)
- **Detect Copied Download Links (Clipboard Watch)**: Can be enabled or disabled anytime under **Settings → Link & Browser Download Detection**. When enabled, returning focus to TURBOFETCH checks the clipboard locally for valid `http(s)://` links and offers a one-click **Download Now / Configure / Dismiss** banner (non-URL text is ignored).
- **Browser Download Capture & Companion Extension**: Can be enabled or disabled in Settings and via the Manifest V3 companion extension in [`clients/browser_extension/`](clients/browser_extension/). Supports drag-and-drop URL capture, `?capture=` handoff links, context-menu *"Download with TURBOFETCH"*, and optional interception of browser downloads into the local Python engine.

### 5. Security Architecture
- **Paired Device Tokens & Direct Control Plane**: Opens straight into the workspace with no passcode login wall, while remote desktop/mobile clients authenticate with SHA-256 hashed device pairing tokens (`tf_...`) over Bearer auth.
- **Loopback IPC Security**: Local Python daemon binds only to `127.0.0.1`, enforces `Authorization: Bearer` tokens, limits payload sizes, and enforces an explicit CORS allowlist (`TURBOFETCH_ALLOWED_ORIGINS`).
- **SSRF & Path Traversal Prevention**: Blocks loopback, private subnets, cloud metadata (`169.254.169.254`), `.local`/`.internal` hostnames, and embedded URL credentials (including across HTTP redirects), and confines output writes inside the chosen destination directory.

### 6. Custom Branded Animation System
- **12 Engine-Driven States**: `INITIALIZING`, `CONNECTING`, `DOWNLOADING`, `CHUNK_DOWNLOADING`, `RETRYING`, `PAUSED`, `RESUMING`, `VERIFYING`, `MERGING`, `COMPLETED`, `FAILED`, and `CANCELLED`—strictly mapped from real chunk, connection, and integrity-verification events.
- **Per-Chunk Stream Visualization**: Displays each logical chunk as an independent stream lane separate from active network connection count; only actively downloading/retrying chunks animate.
- **Cross-Platform & Accessible**: GPU-composited SVG/CSS vector visualizers in the Web UI plus reusable Lottie JSON and native Flutter painters in [`clients/shared/`](clients/shared/), automatically honoring `prefers-reduced-motion` and pausing when tabs or apps go into the background.

---

## Quick Start

### 1. Web Control Plane & Server
```bash
npm install
npm run dev
```
Open the app in your browser to start managing downloads immediately.

For production builds:
```bash
npm run build
npm run start
```

### 2. Local Python Engine + IPC Server (Recommended for Multi-Chunk 4–64 Speeds)
```bash
python3 -m pip install -r engine/requirements.txt
export TURBOFETCH_IPC_TOKEN="your-local-ipc-secret"
PYTHONPATH=engine python3 -m turbofetch_core.ipc_server
```
Enter your `TURBOFETCH_IPC_TOKEN` in **Connection Settings** in the web dashboard to dispatch high-speed multi-connection downloads directly to your device.

### 3. FastAPI Central Sync Backend (Optional Standalone Server)
```bash
python3 -m pip install -r backend/requirements.txt
uvicorn turbofetch_server.main:app --host 0.0.0.0 --port 8000 --app-dir backend
```

---

## Verification & Tests

Run the TypeScript check, production build, and Python core engine unit tests:

```bash
npm run lint
npm run build
PYTHONPATH=engine python3 -m unittest discover -s engine/turbofetch_core/tests -v
```

Additional documentation is available in [`docs/`](docs/):
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/API_DOCUMENTATION.md`](docs/API_DOCUMENTATION.md)
- [`docs/DATABASE_SCHEMA.sql`](docs/DATABASE_SCHEMA.sql)
- [`docs/SETUP_AND_ROADMAP.md`](docs/SETUP_AND_ROADMAP.md)

---

## TurboFetch Windows Desktop Application

A standalone Windows desktop edition is available under [`desktop/windows/`](desktop/windows/). It uses Electron, React, and TypeScript for the native application interface and reuses the existing local Python TurboFetch download engine. The desktop interface opens directly into the dashboard and requires no login, password, remote server, or browser.

### Key features

- Native Windows download manager UI
- Existing TurboFetch multi-chunk download core
- Pause, resume, retry, cancel, queue, and history operations
- Configurable connections and local download directory
- Dark and light themes
- System tray and native file/folder actions
- Loopback-only bearer-authenticated Electron-to-Python IPC

### Architecture

Electron owns native desktop and process lifecycle behavior. A secure preload bridge exposes only controlled operations to the React renderer. The renderer communicates with the existing Python engine over `127.0.0.1:47820`; PyInstaller bundles that engine into the packaged application.

### Windows compatibility

The target is 64-bit Windows 10 and Windows 11. Packaged installer and portable builds are intended to contain Electron, Node runtime components, and Python engine dependencies, so end users do not need separately installed Python or Node.js. The application does not depend on Instabox.sh or the existing web server.

### Installation

Download `TurboFetch-Setup.exe` and run it, or use `TurboFetch-Portable.exe` without installation. Full implementation and build details are documented in [`desktop/windows/README.md`](desktop/windows/README.md).

### Developer build

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/install.ps1
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/dev.ps1
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/package-installer.ps1
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/package-portable.ps1
```

Generated installer: `desktop/windows/build/TurboFetch-Setup.exe`  
Generated portable executable: `desktop/windows/build/TurboFetch-Portable.exe`

### Development status

The Electron shell and React interface are implemented, and existing core unit tests remain the engine verification baseline. Installer, portable executable, Windows 10/11, and real packaged-download verification require execution on a Windows build host.

Screenshots will be added after first packaged-run validation.

---

## Credits

Created and maintained by **Shajith** (`shajithtt786@gmail.com`).  
You can attach or update your GitHub profile/repository link inside the app under **About → Link GitHub** or **Application Settings**.
