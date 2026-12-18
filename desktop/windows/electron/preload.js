const { contextBridge, ipcRenderer } = require("electron");

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld("turboFetch", {
  engine: {
    health: () => invoke("engine:health"),
    jobs: () => invoke("engine:jobs"),
    metrics: (jobId) => invoke("engine:metrics", { jobId }),
    create: (payload) => invoke("engine:create", payload),
    action: (jobId, action) => invoke("engine:action", { jobId, action }),
    settings: (payload) => invoke("engine:settings", payload),
  },
  native: {
    selectDirectory: () => invoke("native:select-directory"),
    selectFile: () => invoke("native:select-file"),
    openPath: (path) => invoke("native:open-path", { path }),
    showItem: (path) => invoke("native:show-item", { path }),
  },
  app: {
    getVersion: () => invoke("app:get-version"),
  },
});
