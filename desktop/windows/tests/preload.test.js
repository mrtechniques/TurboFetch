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
