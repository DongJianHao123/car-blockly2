"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BlocklySnapshotStore = api;
})(typeof globalThis === "object" ? globalThis : this, () => {
  const KEY_PREFIX = "chenlongBlocklySnapshots/v1";
  const MAX_SNAPSHOTS = 20;
  const PROGRAM_FORMAT = "chenlong-blockly-program";
  const PROGRAM_VERSION = 1;

  const keyFor = taskId => `${KEY_PREFIX}/${taskId}`;
  const clone = value => JSON.parse(JSON.stringify(value));

  function read(storage, taskId) {
    try {
      const parsed = JSON.parse(storage.getItem(keyFor(taskId)) || "[]");
      return Array.isArray(parsed)
        ? parsed.filter(item => item && typeof item.id === "string" && item.workspace && typeof item.workspace === "object")
        : [];
    } catch { return []; }
  }

  function write(storage, taskId, entries) {
    storage.setItem(keyFor(taskId), JSON.stringify(entries));
    return entries;
  }

  function list(storage, taskId) {
    return read(storage, taskId).slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function save(storage, taskId, { name, workspace }, now = Date.now()) {
    const entries = read(storage, taskId);
    const entry = {
      id: `snap-${now}-${Math.random().toString(36).slice(2, 8)}`,
      name: String(name || "").trim(),
      createdAt: now,
      workspace: clone(workspace)
    };
    const next = [...entries, entry]
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .slice(0, MAX_SNAPSHOTS);
    write(storage, taskId, next);
    return entry;
  }

  function rename(storage, taskId, id, name) {
    const entries = read(storage, taskId);
    const target = entries.find(item => item.id === id);
    if (!target) return false;
    target.name = String(name || "").trim();
    write(storage, taskId, entries);
    return true;
  }

  function remove(storage, taskId, id) {
    const entries = read(storage, taskId);
    const next = entries.filter(item => item.id !== id);
    if (next.length === entries.length) return false;
    write(storage, taskId, next);
    return true;
  }

  function exportProgram(workspace, { taskId = "", taskLabel = "" } = {}, date = new Date()) {
    return {
      format: PROGRAM_FORMAT,
      version: PROGRAM_VERSION,
      exportedAt: date.toISOString(),
      taskId,
      taskLabel,
      workspace: clone(workspace)
    };
  }

  function parseProgram(text) {
    let raw;
    try { raw = JSON.parse(text); }
    catch { throw new Error("无法读取程序文件：不是有效的 JSON。"); }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("程序文件格式不正确。");
    if (raw.format !== PROGRAM_FORMAT) throw new Error("这不是辰龙 Blockly 程序文件。");
    if (raw.version !== PROGRAM_VERSION) throw new Error("程序文件版本不受支持。");
    if (!raw.workspace || typeof raw.workspace !== "object" || Array.isArray(raw.workspace)) throw new Error("程序文件缺少有效的工作区数据。");
    return raw;
  }

  return Object.freeze({
    KEY_PREFIX, MAX_SNAPSHOTS, PROGRAM_FORMAT, PROGRAM_VERSION,
    keyFor, list, save, rename, remove, exportProgram, parseProgram
  });
});
