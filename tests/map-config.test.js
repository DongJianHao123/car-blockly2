"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const maps = require("../guangyang-map-config.js");

test("competition final task 1 is registered with the exact layout", () => {
  const task = maps.TASKS["GYI-FINAL-01"];
  assert.ok(task);
  assert.equal(task.key, "guangyangFinal1");
  assert.equal(task.name, "广阳岛综合任务1");
  const layout = maps.defaultLayout("GYI-FINAL-01");
  assert.deepEqual(layout.checkpoints, []);
  assert.deepEqual(layout.targets, [[-9.8687, -6.7181]]);
  assert.deepEqual(layout.storage, [-10.7336, -8.0772]);
  assert.deepEqual(layout.distractors, [[-8.0772, 5.4826], [-2.4865, -4.4015]]);
  assert.deepEqual(layout.obstacles, []);
});
