# TURBOFETCH — Setup Instructions & Development Roadmap

## 1. Running the Web Control Plane (Current Workspace)

```bash
npm install
npm run dev        # Starts Express + SQLite + WebSocket + Vite on http://localhost:3000
npm run lint       # TypeScript type-check
npm run build      # Production Vite bundle
```

## 2. Running the Local Python Download Engine (`turbofetch_core`)

```bash
cd engine
pip install -r turbofetch_core/requirements.txt
python3 -m unittest discover -s turbofetch_core/tests -v
python3 -m turbofetch_core.ipc_server   # Listens on http://127.0.0.1:47820
```

## 3. Running the FastAPI Central Server (`Instabox.sh` VPS)

```bash
cd backend
pip install -r turbofetch_server/requirements.txt
export DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/turbofetch"
uvicorn turbofetch_server.main:app --host 0.0.0.0 --port 8000
```

## 4. Development Roadmap (Next Steps for Google Antigravity)

1. **Windows Desktop Packaging:** Wire Flutter `file_selector` and Windows toast notifications in `clients/desktop/` and bundle `turbofetch_core` via PyInstaller/embedded Python.
2. **Android Native Engine Completion:** Implement OkHttp/Cronet segmented Range downloader + `WorkManager` constraints inside `clients/mobile/android/TurboFetchForegroundService.kt`.
3. **Instabox.sh Deployment:** Provision Nginx TLS reverse proxy, PostgreSQL 16, systemd service for `uvicorn turbofetch_server.main:app`, and Let's Encrypt certificates.
4. **Media Pipeline:** Add end-to-end integration tests for `media_handler.py` FFmpeg HLS/DASH remuxing against non-DRM sample manifests.
