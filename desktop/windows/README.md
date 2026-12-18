# TurboFetch Windows Desktop

## Overview

TurboFetch Windows is an authentication-free Electron desktop application that runs the existing `turbofetch_core` Python download engine locally. It does not require the web dashboard, Instabox.sh, an external Python or Node.js runtime in packaged builds, or a remote TurboFetch server.
The application uses the official TurboFetch rocket logo and is built by mr_techniques.

## Architecture

- **Electron main process:** starts and monitors the engine, owns native dialogs/tray behavior, and exposes a restricted IPC API.
- **Secure preload:** uses `contextIsolation` and exposes only validated TurboFetch operations to the React renderer.
- **React + Vite:** desktop interface with dashboard, queue, history, settings, and download actions.
- **Python engine:** reuses `engine/turbofetch_core/`; it is bundled with PyInstaller for distribution.
- **Loopback IPC:** Electron allocates a free localhost port, then passes that port and a random bearer token to the engine. This prevents accidental connections to another TurboFetch process.

## Technology stack

Electron, React 19, TypeScript, Vite, Python, PyInstaller, electron-builder.

## Directory structure

```text
desktop/windows/
  electron/         Electron main and preload processes
  src/              React application
  python-engine/    PyInstaller output/specification
  scripts/          setup, build, test, and packaging scripts
  tests/            desktop verification tests
  build/            generated packaging output
  dist/             generated Vite output
```

## Requirements

- Windows 10 or Windows 11, x64
- Internet access for requested downloads
- Developer builds: Node.js 20+, npm, Python 3.11+, and Visual C++ build prerequisites used by the Python environment

Packaged installers and portable builds bundle Electron, Node runtime components, and the PyInstaller engine; end users do not install Python or Node.js.

## Install dependencies

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/install.ps1
```

## Development

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/dev.ps1
```

The Electron process starts the local engine. In development mode, the Python module is started with the repository's Python executable or `PYTHON_EXECUTABLE`.

## Engine integration

The desktop app calls the existing `/jobs`, `/jobs/{id}/metrics`, `/jobs/{id}/{action}`, `/settings`, and `/health` IPC endpoints. Download data and history remain in the existing SQLite-backed core. Packaged builds run `process.resourcesPath/python-engine/turbofetch-engine.exe`, while electron-builder copies `desktop/windows/python-engine/dist/` to `python-engine/` in application resources.

The engine runs with hidden, non-interactive process settings. Standard output and standard error are written to `turbofetch-engine.out.log` and `turbofetch-engine.err.log` in the application's log directory.

## Storage

- Development engine database: the existing core default or `TURBOFETCH_LOCAL_DB`
- Packaged engine database: Electron user-data `turbofetch.db`
- Desktop theme, selected directory, and connection preferences: Electron renderer local storage
- Partial files and chunk data: managed by `turbofetch_core`

## Build

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/build-frontend.ps1
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/package-engine.ps1
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/test.ps1
```

## Installer

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/package-installer.ps1
```

Output: `desktop/windows/build/TurboFetch-Setup.exe`

## Portable

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/package-portable.ps1
```

Output: `desktop/windows/build/TurboFetch-Portable.exe`

## Testing

```powershell
powershell -ExecutionPolicy Bypass -File desktop/windows/scripts/test.ps1
```

This runs desktop smoke tests, the React/TypeScript/Vite build, and existing Python core unit tests. Real Windows installer, Windows 10/11, tray, and end-user runtime testing must be performed on a Windows machine.

## Security

- Renderer node integration is disabled.
- Context isolation is enabled.
- The preload exposes a narrow API only.
- The Python IPC service binds to loopback and uses bearer authentication.
- URLs and destination paths remain subject to existing core SSRF and confined-path validation.

## Known limitations

- Electron application tray and native shell behavior require Windows runtime verification.
- The final NSIS and portable executables are generated only after dependencies and PyInstaller are available on a Windows build host.
- Download metrics expose core status data to the renderer but this first desktop UI intentionally avoids maintaining a duplicate download engine.
