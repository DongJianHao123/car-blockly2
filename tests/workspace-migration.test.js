"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ensureMainFunctionSnapshot, migrateLegacyBlocks } = require("../workspace-migration.js");

function block(type, extra = {}) { return { type, id: type, ...extra }; }

test("old drafts are wrapped into one main function ordered top to bottom", () => {
  const snapshot = { blocks: { languageVersion: 0, blocks: [
    block("robot_move_cm", { x: 20, y: 300 }),
    block("robot_wait", { x: 20, y: 100 }),
    block("math_number", { x: 400, y: 100 })
  ] } };
  const result = ensureMainFunctionSnapshot(snapshot);
  const roots = result.blocks.blocks;
  const main = roots.find(item => item.type === "robot_start");
  assert.ok(main);
  assert.equal(main.inputs.DO.block.type, "robot_wait");
  assert.equal(main.inputs.DO.block.next.block.type, "robot_move_cm");
  assert.equal(roots.some(item => item.type === "math_number"), true);
  assert.equal(roots.filter(item => item.type === "robot_start").length, 1);
});

test("an existing main function is not wrapped again", () => {
  const snapshot = { blocks: { languageVersion: 0, blocks: [block("robot_start", { inputs: { DO: { block: block("robot_wait") } } })] } };
  assert.equal(ensureMainFunctionSnapshot(snapshot), snapshot);
});

test("empty workspace receives a main function", () => {
  const result = ensureMainFunctionSnapshot({ blocks: { languageVersion: 0, blocks: [] } });
  assert.equal(result.blocks.blocks[0].type, "robot_start");
});

test("legacy seconds movement and turn blocks are preserved inside the main function", () => {
  const seconds = value => ({ shadow: { type: "math_number", fields: { NUM: value } } });
  const snapshot = { blocks: { languageVersion: 0, blocks: [
    block("robot_move", { x: 20, y: 100, fields: { DIR: "forward" }, inputs: { SECONDS: seconds("1") } }),
    block("robot_turn", { x: 20, y: 220, fields: { DIR: "left" }, inputs: { SECONDS: seconds("0.5") } }),
    block("robot_turn_left", { x: 20, y: 340, inputs: { SECONDS: seconds("0.25") } }),
    block("robot_turn_right", { x: 20, y: 460, inputs: { SECONDS: seconds("0.25") } })
  ] } };
  const result = ensureMainFunctionSnapshot(snapshot);
  const main = result.blocks.blocks.find(item => item.type === "robot_start");
  const first = main.inputs.DO.block;
  assert.equal(first.type, "robot_move");
  assert.equal(first.fields.DIR, "forward");
  assert.equal(first.inputs.SECONDS.shadow.fields.NUM, "1");
  assert.equal(first.next.block.type, "robot_turn");
  assert.equal(first.next.block.fields.DIR, "left");
  assert.equal(first.next.block.next.block.type, "robot_turn_left");
  assert.equal(first.next.block.next.block.inputs.SECONDS.shadow.fields.NUM, "0.25");
  assert.equal(first.next.block.next.block.next.block.type, "robot_turn_right");
});

test("legacy board blocks migrate to vision blocks and expose the model", () => {
  const snapshot = { blocks: { languageVersion: 0, blocks: [
    block("robot_board_sees", { fields: { MODEL: "tennis" }, inputs: { CONFIDENCE: { shadow: { type: "math_number", fields: { NUM: "0.6" } } } } }),
    block("robot_board_approach", { fields: { MODEL: "bottle" }, inputs: { SPEED: { shadow: { type: "math_number", fields: { NUM: "30" } } } } })
  ] } };
  const result = migrateLegacyBlocks(snapshot);
  assert.equal(result.snapshot.blocks.blocks[0].type, "robot_vision_sees");
  assert.equal(result.snapshot.blocks.blocks[0].fields.TARGET, "全部");
  assert.equal(result.snapshot.blocks.blocks[0].fields.MODEL, undefined);
  assert.equal(result.snapshot.blocks.blocks[1].type, "robot_vision_approach");
  assert.equal(result.snapshot.blocks.blocks[1].fields.MODEL, "bottle");
  assert.equal(result.snapshot.blocks.blocks[1].inputs.SPEED.shadow.fields.NUM, "30");
  assert.equal(result.snapshot.blocks.blocks[1].inputs.TURN_SPEED.shadow.fields.NUM, "30");
  assert.equal(result.snapshot.blocks.blocks[1].inputs.BOX_WIDTH.shadow.fields.NUM, "320");
  assert.equal(result.legacyModel, "tennis");
});
