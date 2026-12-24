"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const store = require("../snapshot-store.js");

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.has(key) ? data.get(key) : null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
}

test("snapshots are isolated by task and capped at 20", () => {
  const storage = memoryStorage();
  for (let index = 0; index < 35; index += 1) store.save(storage, "task-a", { name: `S${index}`, workspace: { n: index } }, index);
  store.save(storage, "task-b", { name: "B", workspace: { n: 1 } }, 1);
  const a = store.list(storage, "task-a");
  assert.equal(a.length, 20);
  assert.equal(a[0].name, "S34");
  assert.equal(a.at(-1).name, "S15");
  assert.equal(store.list(storage, "task-b").length, 1);
});

test("rename and delete operate on one task only", () => {
  const storage = memoryStorage();
  const entry = store.save(storage, "task-a", { name: "旧名", workspace: {} }, 1);
  store.save(storage, "task-b", { name: "别动", workspace: {} }, 2);
  store.rename(storage, "task-a", entry.id, "新名");
  assert.equal(store.list(storage, "task-a")[0].name, "新名");
  store.remove(storage, "task-a", entry.id);
  assert.equal(store.list(storage, "task-a").length, 0);
  assert.equal(store.list(storage, "task-b")[0].name, "别动");
});

test("unnamed snapshots keep an empty name so the UI can show the time", () => {
  const storage = memoryStorage();
  const entry = store.save(storage, "task-a", { name: "   ", workspace: {} }, 1);
  assert.equal(entry.name, "");
  store.rename(storage, "task-a", entry.id, "");
  assert.equal(store.list(storage, "task-a")[0].name, "");
});

test("corrupt storage degrades to an empty list", () => {
  const storage = memoryStorage();
  storage.setItem(store.keyFor("task-a"), "{not json");
  assert.deepEqual(store.list(storage, "task-a"), []);
});

test("program export/import validates the competition envelope", () => {
  const workspace = { blocks: { languageVersion: 0, blocks: [] } };
  const program = store.exportProgram(workspace, { taskId: "patrol", taskLabel: "任务：巡逻送包裹" }, new Date("2026-11-06T00:00:00.000Z"));
  assert.equal(program.format, "chenlong-blockly-program");
  assert.equal(program.version, 1);
  const parsed = store.parseProgram(JSON.stringify(program));
  assert.deepEqual(parsed.workspace, workspace);
  assert.throws(() => store.parseProgram(JSON.stringify({ ...program, version: 2 })), /版本/);
  assert.throws(() => store.parseProgram(JSON.stringify({ ...program, workspace: null })), /工作区/);
  assert.throws(() => store.parseProgram("{bad"), /读取/);
});
