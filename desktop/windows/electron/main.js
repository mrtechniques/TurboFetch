const { app, BrowserWindow, dialog, ipcMain, shell, Tray, Menu, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const net = require("node:net");

let IPC_PORT = 0;
let IPC_BASE = "";
const IPC_TOKEN = crypto.randomBytes(24).toString("hex");
let mainWindow = null;
let tray = null;
let engineProcess = null;
let isQuitting = false;
let engineRestartTimer = null;

function appDataPath(name) {
  const root = app.isPackaged ? app.getPath("userData") : path.join(__dirname, "..", ".local");
  fs.mkdirSync(root, { recursive: true });
  return path.join(root, name);
}

function logDir() {
  const directory = appDataPath("logs");
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function appendEngineLog(stream, data) {
  const file = path.join(logDir(), stream === "stderr" ? "turbofetch-engine.err.log" : "turbofetch-engine.out.log");
  fs.appendFileSync(file, data.toString(), { encoding: "utf8" });
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a local engine port."));
        return;
      }
      const port = address.port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function requestEngine(method, route, body) {
  const response = await fetch(`${IPC_BASE}${route}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${IPC_TOKEN}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload = {};
  if (text) payload = JSON.parse(text);
  if (!response.ok) throw new Error(payload.error || `Engine request failed (${response.status})`);
  return payload;
}

async function engineHealth() {
  try {
    const response = await fetch(`${IPC_BASE}/health`);
    return response.ok;
  } catch {
    return false;
  }
}

function engineExecutable() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "python-engine", "turbofetch-engine.exe");
  }
  return null;
}

async function startEngine() {
  if (await engineHealth()) return;
  if (!IPC_PORT) IPC_PORT = await findAvailablePort();
  IPC_BASE = `http://127.0.0.1:${IPC_PORT}`;
  const packaged = engineExecutable();
  if (packaged && fs.existsSync(packaged)) {
    const engineWorkingDirectory = appDataPath("engine");
    fs.mkdirSync(engineWorkingDirectory, { recursive: true });
    engineProcess = spawn(packaged, [], {
      env: {
        ...process.env,
        TURBOFETCH_IPC_TOKEN: IPC_TOKEN,
        TURBOFETCH_IPC_PORT: String(IPC_PORT),
        TURBOFETCH_LOCAL_DB: appDataPath("turbofetch.db"),
      },
      cwd: engineWorkingDirectory,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });
  } else {
    const repoRoot = path.resolve(__dirname, "..", "..", "..");
    engineProcess = spawn(process.env.PYTHON_EXECUTABLE || "python", ["-m", "turbofetch_core.ipc_server"], {
      cwd: repoRoot,
      env: {
        ...process.env,
        PYTHONPATH: path.join(repoRoot, "engine"),
        TURBOFETCH_IPC_TOKEN: IPC_TOKEN,
        TURBOFETCH_IPC_PORT: String(IPC_PORT),
        TURBOFETCH_LOCAL_DB: appDataPath("turbofetch.db"),
      },
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });
  }

  engineProcess.stdout?.on("data", (data) => appendEngineLog("stdout", data));
  engineProcess.stderr?.on("data", (data) => appendEngineLog("stderr", data));
  engineProcess.on("exit", (code) => {
    engineProcess = null;
    if (!isQuitting) {
      engineRestartTimer = setTimeout(startEngine, 1500);
      engineRestartTimer.unref();
    }
  });

  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (await engineHealth()) return;
  }
  throw new Error("The local TurboFetch engine did not start.");
}

function stopEngine() {
  if (engineRestartTimer) {
    clearTimeout(engineRestartTimer);
    engineRestartTimer = null;
  }
  if (!engineProcess || engineProcess.killed) return;
  engineProcess.kill();
  engineProcess = null;
}

function safePath(value) {
  if (typeof value !== "string") return null;
  return path.resolve(value);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: "TurboFetch",
    backgroundColor: "#0b1020",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.TURBOFETCH_DEV_SERVER) {
    mainWindow.loadURL(process.env.TURBOFETCH_DEV_SERVER);
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const iconPath = path.join(__dirname, "..", "resources", "icon.ico");
  tray = fs.existsSync(iconPath) ? new Tray(iconPath) : new Tray(process.execPath);
  tray.setToolTip("TurboFetch");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open TurboFetch", click: () => mainWindow?.show() },
    { label: "Quit", click: () => app.quit() },
  ]));
  tray.on("double-click", () => mainWindow?.show());
}

function registerIpc() {
  ipcMain.handle("engine:health", () => engineHealth());
  ipcMain.handle("engine:jobs", async () => (await requestEngine("GET", "/jobs")).jobs || []);
  ipcMain.handle("engine:metrics", async (_event, { jobId }) =>
    requestEngine("GET", `/jobs/${encodeURIComponent(jobId)}/metrics`));
  ipcMain.handle("engine:create", async (_event, payload) => requestEngine("POST", "/jobs", payload));
  ipcMain.handle("engine:action", async (_event, { jobId, action }) =>
    requestEngine("POST", `/jobs/${encodeURIComponent(jobId)}/${encodeURIComponent(action)}`));
  ipcMain.handle("engine:settings", async (_event, payload) => requestEngine("PATCH", "/settings", payload));
  ipcMain.handle("native:select-directory", async () => {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory"] });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("native:select-file", async () => {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ["openFile"] });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("native:open-path", async (_event, { path: target }) => {
    const resolved = safePath(target);
    return resolved ? shell.openPath(resolved) : "Invalid path";
  });
  ipcMain.handle("native:show-item", async (_event, { path: target }) => {
    const resolved = safePath(target);
    if (resolved) shell.showItemInFolder(resolved);
  });
  ipcMain.handle("app:get-version", () => app.getVersion());
}

app.on("before-quit", () => {
  isQuitting = true;
  stopEngine();
});

app.whenReady().then(async () => {
  registerIpc();
  createWindow();
  createTray();
  try {
    await startEngine();
  } catch (error) {
    dialog.showErrorBox("TurboFetch engine error", error.message);
  }
});

app.on("window-all-closed", () => {});
