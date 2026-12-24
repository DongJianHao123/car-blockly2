"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const noLine = { error: null, centers: [], intersection: null };

test("line-loss error is reported in Chinese", async () => {
  const { JunctionPolicy } = await import("../lane/src/junction_policy.mjs");
  const policy = new JunctionPolicy();
  let error = null;
  for (let i = 1; i <= 20; i += 1) {
    try {
      policy.step(i, noLine, i * 0.1);
    } catch (caught) {
      error = caught;
      break;
    }
  }
  assert.ok(error, "连续丢线 1.2 秒后应报错");
  assert.match(error.message, /连续 1\.2 秒未识别到巡线色带/);
});

test("line-loss error says the line left the camera view when it was at the edge", async () => {
  const { JunctionPolicy } = await import("../lane/src/junction_policy.mjs");
  const policy = new JunctionPolicy();
  // A valid but far-left line centre marks the track as leaving the view.
  policy.step(1, { error: 0, centers: [[90, 10]], intersection: null }, 0.1);
  let error = null;
  for (let i = 2; i <= 20; i += 1) {
    try {
      policy.step(i, noLine, i * 0.1);
    } catch (caught) {
      error = caught;
      break;
    }
  }
  assert.ok(error, "连续丢线 1.2 秒后应报错");
  assert.match(error.message, /巡线已离开摄像头画面/);
});

test("invalid follow parameters are reported in Chinese", async () => {
  const { resolveFollowParams } = await import("../lane/src/follow_config.mjs");
  assert.throws(() => resolveFollowParams(null), /巡线参数必须是对象/);
  assert.throws(() => resolveFollowParams({ base: 999 }), /巡线参数 base 无效/);
});
