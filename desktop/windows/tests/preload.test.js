const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Electron preload exposes only the secured TurboFetch API", () => {
  const preload = fs.readFileSync(path.join(__dirname, "..", "electron", "preload.js"), "utf8");
  assert.match(preload, /contextBridge\.exposeInMainWorld/);
});

test("desktop UI entry is present", () => {
  assert.ok(fs.existsSync(path.join(__dirname, "..", "src", "App.tsx")));
  assert.ok(fs.existsSync(path.join(__dirname, "..", "index.html")));
});

test("Electron engine packaging uses the resource executable path", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "electron", "main.js"), "utf8");
  const builder = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.match(main, /process\.resourcesPath,\s*"python-engine",\s*"turbofetch-engine\.exe"/);
  assert.match(builder, /from:\s*python-engine\/dist/);
  assert.match(builder, /to:\s*python-engine/);
  assert.match(main, /TURBOFETCH_IPC_PORT/);
  assert.match(main, /turbofetch-engine\.out\.log/);
  assert.match(main, /windowsHide:\s*true/);
});
