"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createServer } = require("../server.js");

test("local server serves assets while refusing legacy APIs, writes and private files", async t => {
  const root = path.resolve(__dirname, "..");
  const before = fs.readdirSync(root).sort();
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const home = await fetch(base + "/");
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /value="patrol" selected/);
  assert.doesNotMatch(html, /auth-guard|最终成绩以后台计算为准|id="adminButton"|id="exportRunRecordButton"/);
  const health = await (await fetch(base + "/api/health")).json();
  assert.equal(health.mode, "local");
  assert.equal(health.capabilities.runRecords, false);
  assert.equal(health.capabilities.authentication, false);
  for (const endpoint of ["/api/v1/auth/me", "/api/v1/records", "/api/records", "/api/workspaces", "/api/v1/workspace/sources", "/api/v1/sessions"]) {
    assert.equal((await fetch(base + endpoint)).status, 404, endpoint);
  }
  for (const endpoint of ["/api/v1/sessions", "/api/records", "/api/workspaces/example", "/app.js"]) {
    assert.equal((await fetch(base + endpoint, { method: "POST", body: "{}" })).status, 405, endpoint);
  }
  for (const file of ["/server.js", "/package.json", "/.runtime/auth/store.json", "/.blockly-data/primary-blockly-store.json", "/vendor/%2e%2e%5cserver.js", "/vendor/%2f..%2fserver.js"]) {
    assert.equal((await fetch(base + file)).status, 404, file);
  }
  for (const script of ["/snapshot-store.js", "/workspace-migration.js"]) {
    assert.equal((await fetch(base + script)).status, 200, script);
  }
  const js = await fetch(base + "/app.js");
  assert.equal(js.headers.get("cache-control"), "no-store");
  const content = await js.text();
  assert.doesNotMatch(content, /["'`]\/api\//);
  const range = await fetch(base + "/app.js", { headers: { Range: "bytes=0-15" } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 16);
  assert.equal((await fetch(base + "/app.js", { headers: { Range: "bytes=-0" } })).status, 416);
  const head = await fetch(base + "/app.js", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal((await head.text()).length, 0);
  assert.deepEqual(fs.readdirSync(root).sort(), before, "requests must not create data directories");
});


