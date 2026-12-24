"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BlocklyWorkspaceMigration = api;
})(typeof globalThis === "object" ? globalThis : this, () => {
  const LEGACY_BLOCK_TYPES = Object.freeze({
    robot_board_detect: "robot_vision_detect",
    robot_board_sees: "robot_vision_sees",
    robot_board_approach: "robot_vision_approach"
  });
  const PROCEDURE_TYPES = new Set(["procedures_defnoreturn", "procedures_defreturn"]);
  const STATEMENT_TYPES = new Set([
    "robot_move_cm", "robot_move", "robot_turn", "robot_turn_left", "robot_turn_right",
    "robot_turn_left_90", "robot_turn_right_90", "robot_turn_left_angle", "robot_turn_right_angle",
    "robot_wait", "robot_gripper", "robot_if_obstacle", "robot_sequence", "robot_forever",
    "robot_follow_road", "robot_take_exit", "robot_vision_approach", "robot_follow_line",
    "robot_board_approach", "controls_if", "controls_repeat_ext", "controls_whileUntil",
    "controls_for", "controls_forEach", "controls_flow_statements", "text_print",
    "procedures_callnoreturn", "procedures_callreturn"
  ]);

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  function hasMainFunction(snapshot) {
    return Boolean(snapshot && typeof snapshot === "object"
      && Array.isArray(snapshot.blocks?.blocks)
      && snapshot.blocks.blocks.some(block => block?.type === "robot_start"));
  }

  function forEachBlock(block, callback) {
    if (!block || typeof block !== "object") return;
    callback(block);
    for (const input of Object.values(block.inputs || {})) {
      if (input?.block) forEachBlock(input.block, callback);
      if (input?.shadow) forEachBlock(input.shadow, callback);
    }
    if (block.next?.block) forEachBlock(block.next.block, callback);
  }

  function migrateLegacyBlocks(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return { snapshot, legacyModel: null };
    const next = clone(snapshot);
    let legacyModel = null;
    const roots = next.blocks?.blocks;
    if (Array.isArray(roots)) roots.forEach(block => forEachBlock(block, item => {
      const mapped = LEGACY_BLOCK_TYPES[item.type];
      if (!mapped) return;
      if (typeof item.fields?.MODEL === "string" && item.fields.MODEL.trim() && !legacyModel) legacyModel = item.fields.MODEL.trim();
      item.type = mapped;
      if (mapped === "robot_vision_approach") {
        const previous = item.inputs && typeof item.inputs === "object" ? item.inputs : {};
        const previousModel = typeof item.fields?.MODEL === "string" ? item.fields.MODEL.trim() : "";
        item.fields = { MODEL: previousModel || "tennis" };
        item.inputs = {};
        const defaults = { SPEED: "30", TURN_SPEED: "30", BOX_WIDTH: "320" };
        for (const [key, fallback] of Object.entries(defaults)) {
          const value = previous[key];
          const shadow = value?.shadow || (value?.block?.type === "math_number" ? value.block : null);
          item.inputs[key] = { shadow: shadow || { type: "math_number", fields: { NUM: fallback } } };
        }
      } else item.fields = { TARGET: "全部" };
    }));
    return { snapshot: next, legacyModel };
  }

  function blockPosition(block) {
    return [Number(block.x) || 0, Number(block.y) || 0];
  }

  function isCandidate(block) {
    return Boolean(block) && !PROCEDURE_TYPES.has(block.type)
      && (STATEMENT_TYPES.has(block.type) || /^procedures_call/.test(block.type));
  }

  function tailOf(block) {
    let tail = block;
    const seen = new Set();
    while (tail.next?.block && !seen.has(tail.next.block)) {
      seen.add(tail.next.block);
      tail = tail.next.block;
    }
    return tail;
  }

  function ensureMainFunctionSnapshot(snapshot) {
    if (hasMainFunction(snapshot)) return snapshot;
    const source = snapshot && typeof snapshot === "object" ? clone(snapshot) : {};
    const container = source.blocks && typeof source.blocks === "object" ? source.blocks : { languageVersion: 0, blocks: [] };
    source.blocks = container;
    if (!Array.isArray(container.blocks)) container.blocks = [];

    const candidates = container.blocks
      .filter(isCandidate)
      .slice()
      .sort((a, b) => {
        const [ax, ay] = blockPosition(a);
        const [bx, by] = blockPosition(b);
        return ay - by || ax - bx;
      });
    const main = { type: "robot_start", x: 40, y: 40 };
    if (candidates.length) {
      main.x = Math.min(...candidates.map(item => blockPosition(item)[0]));
      main.y = Math.min(...candidates.map(item => blockPosition(item)[1])) - 100;
      main.inputs = { DO: { block: candidates[0] } };
      for (let index = 1; index < candidates.length; index += 1) {
        tailOf(candidates[index - 1]).next = { block: candidates[index] };
      }
      const wrapped = new Set(candidates);
      container.blocks = [main, ...container.blocks.filter(block => !wrapped.has(block))];
    } else {
      container.blocks = [main, ...container.blocks];
    }
    return source;
  }

  return Object.freeze({ LEGACY_BLOCK_TYPES, STATEMENT_TYPES, migrateLegacyBlocks, ensureMainFunctionSnapshot });
});
