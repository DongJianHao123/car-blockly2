"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../real-board.js");

function session(extra = {}) {
  return {
    settings: { address: "http://192.168.4.1", source: "robot", model: "tennis", moveSpeed: 30, turnSpeed: 30 },
    controller: { signal: new AbortController().signal },
    transport: { request: async () => {} },
    boardCameraOpened: true,
    commanded: false,
    ...extra
  };
}

function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", body: options.body });
    return handler(String(url), options);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const ok = payload => ({ ok: true, json: async () => payload });

test("robot-camera vision queries /api/detect and derives box state", async t => {
  const fake = stubFetch(() => ok({ boxes: [{ x1: 100, x2: 200, y1: 10, y2: 110 }, { x1: 400, x2: 440, y1: 0, y2: 40 }] }));
  t.after(fake.restore);
  assert.equal(await globalThis.RealBoard.executeVision(session(), "count", ["目标物", 0.6]), 2);
  assert.equal(await globalThis.RealBoard.executeVision(session(), "sees", ["目标物", 0.6]), true);
  assert.equal(await globalThis.RealBoard.executeVision(session(), "direction", ["目标物", 0.6]), "右");
  assert.equal(await globalThis.RealBoard.executeVision(session(), "centered", ["目标物", 0.6]), false);
  assert.equal(await globalThis.RealBoard.executeVision(session(), "near", ["目标物", 0.6]), false);
  assert.deepEqual(await globalThis.RealBoard.executeVision(session(), "detect", ["全部", 0.6]), [{ x1: 100, x2: 200, y1: 10, y2: 110 }, { x1: 400, x2: 440, y1: 0, y2: 40 }]);
  assert.match(fake.calls[0].url, /\/api\/detect\?model=tennis&conf=0\.6&iou=0\.45$/);
});

test("robot-camera approach drives /api/demo and sends speeds unchanged", async t => {
  const states = [{ state: "running" }, { state: "done" }];
  const fake = stubFetch(url => {
    if (url.endsWith("/api/demo/init")) return ok({});
    if (url.endsWith("/api/demo/status")) return ok(states.shift());
    return ok({});
  });
  t.after(fake.restore);
  assert.equal(await globalThis.RealBoard.executeVision(session(), "approach", ["tennis", 30, 40, 480]), true);
  const init = fake.calls.find(call => call.url.endsWith("/api/demo/init"));
  assert.deepEqual(JSON.parse(init.body), {
    action: "approach", model: "tennis", target_size: 480,
    speed: 30, turn_speed: 40, mode: "once", wait: false
  });
  assert.ok(fake.calls.some(call => call.url.endsWith("/api/demo/stop")));
});

test("robot-camera approach requires a model and clamps the parameters", async t => {
  const fake = stubFetch(() => ok({}));
  t.after(fake.restore);
  await assert.rejects(globalThis.RealBoard.executeVision(session(), "approach", ["", 30, 30, 320]), /识别模型名称/);
  await assert.rejects(globalThis.RealBoard.executeVision(session(), "approach", ["tennis", 51, 30, 320]), /直行速度需在 0～50 之间/);
  await assert.rejects(globalThis.RealBoard.executeVision(session(), "approach", ["tennis", 30, 30, 0]), /目标框宽需在 1～2000 之间/);
  assert.equal(fake.calls.length, 0);
});

test("a failing camera open leaves the session un-opened", async t => {
  const fake = stubFetch(() => ok({ boxes: [] }));
  t.after(fake.restore);
  await assert.rejects(globalThis.RealBoard.executeVision(session({
    boardCameraOpened: false,
    transport: { request: async () => { throw new Error("offline"); } }
  }), "count", ["目标物", 0.6]), /offline/);
  assert.equal(fake.calls.length, 0);
});
