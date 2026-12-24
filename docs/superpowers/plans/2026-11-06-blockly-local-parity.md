# Blockly 本地版功能补齐实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把大赛版的 7 项能力补齐到本地教学版，同时保留 13 个场景、本机摄像头和模块化结构。

**Architecture:** 在现有模块边界内增量改造。新增 `snapshot-store.js`（快照存取与程序文件格式校验）和 `workspace-migration.js`（旧草稿的纯 JSON 迁移），`app.js` 负责主函数执行、UI 编排和计时；`real-car.js` 增加厘米/角度指令；`real-board.js` 去掉积木注册、统一为小车摄像头识别执行器。

**Tech Stack:** 原生 JS + Blockly 9.3.3 + Three.js + Node `node:test`。

**关键约束：**
- 本地目录不是 git 仓库，无法提交；每个任务完成后用 `node --check` 与 `npm test` 验证。
- 参考规格：`docs/superpowers/specs/2026-11-06-blockly-local-parity-design.md`。
- 保持 `GYI-PRIMARY-01/02/03` 不变，新任务使用 `GYI-FINAL-01`。

---

## 文件结构

| 文件 | 职责 | 动作 |
|---|---|---|
| `snapshot-store.js` | 本机快照 CRUD、30 条上限、导入导出格式校验 | 新建 |
| `workspace-migration.js` | 旧积木类型迁移、主函数包装（纯 JSON，可单测） | 新建 |
| `real-car.js` | 实车厘米/角度指令、速度设置、识别模型设置 | 修改 |
| `real-board.js` | 实车摄像头识别/靠近/巡线执行器，去掉积木注册 | 重写 |
| `guangyang-map-config.js` | 新增 `GYI-FINAL-01` 布局与数量字段 | 修改 |
| `guangyang-scoring.js` | 新增 `GYI-FINAL-01` 效率策略 | 修改 |
| `index.html` | 主函数分类、快照/导入导出、顶栏速度、计时按钮、新场景 | 修改 |
| `styles.css` | 顶栏速度、快照弹窗、toast、计时显示 | 修改 |
| `app.js` | 主函数执行、快照 UI、计时、视觉/巡线积木、实车 cm/angle 放行 | 修改 |
| `package.json` | `check` 覆盖新文件 | 修改 |
| `tests/snapshot-store.test.js` | 快照存取/淘汰/导入校验 | 新建 |
| `tests/workspace-migration.test.js` | 主函数包装与旧积木迁移 | 新建 |
| `tests/real-car.test.js` | 厘米/角度参数、1 秒等待、无额外 stop | 修改 |
| `tests/map-config.test.js` | 新任务布局与评分策略 | 新建 |

---

## Task 1: 实车厘米/角度指令

**Files:**
- Modify: `real-car.js:59-77`, `real-car.js:254-287`
- Modify: `app.js:6742-6753`
- Test: `tests/real-car.test.js`

- [ ] **Step 1: 写失败测试**

在 `tests/real-car.test.js` 追加：

```js
test("centimetre and angle actions send distance/angle, wait 1s and never append stop", async () => {
  const calls = [], delays = [];
  const transport = new Transport({ address: "192.168.4.1", fetcher: async url => calls.push(new URL(url)), sleep: async ms => delays.push(ms) });
  await transport.move("up", { speed: 30, distance: 50 });
  await transport.move("left", { speed: 30, angle: 90 });
  assert.equal(calls[0].searchParams.get("distance"), "50");
  assert.equal(calls[0].searchParams.get("action"), "up");
  assert.equal(calls[0].searchParams.get("speed"), "30");
  assert.equal(calls[1].searchParams.get("angle"), "90");
  assert.equal(calls[1].searchParams.has("distance"), false);
  assert.deepEqual(calls.map(call => call.searchParams.get("action")), ["up", "left"]);
  assert.deepEqual(delays, [1000, 1000]);
});

test("out-of-range distance and angle are rejected before any request", async () => {
  const calls = [];
  const transport = new Transport({ address: "192.168.4.1", fetcher: async url => calls.push(url), sleep: async () => {} });
  await assert.rejects(transport.move("up", { speed: 30, distance: 0 }));
  await assert.rejects(transport.move("up", { speed: 30, distance: 501 }));
  await assert.rejects(transport.move("left", { speed: 30, angle: 0 }));
  await assert.rejects(transport.move("left", { speed: 30, angle: 361 }));
  assert.deepEqual(calls, []);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/real-car.test.js`
Expected: FAIL，`transport.move is not a function`

- [ ] **Step 3: 实现 `Transport.move`**

在 `real-car.js` 的 `Transport` 类中、`motion` 之前加入：

```js
async move(action, { speed = 30, distance = null, angle = null, signal } = {}) {
  if (!ACTIONS.has(action)) throw new Error("不支持的实车动作。");
  const url = new URL(`${this.address}/api/control`);
  url.searchParams.set("action", action);
  url.searchParams.set("speed", String(Math.round(positiveNumber(speed, 0, 100, "速度"))));
  if (distance !== null) url.searchParams.set("distance", String(Math.round(positiveNumber(distance, 0.1, 500, "移动距离"))));
  if (angle !== null) url.searchParams.set("angle", String(Math.round(positiveNumber(angle, 1, 360, "转向角度"))));
  await this.request(url.href, { signal });
  await this.sleep(1000, signal);
}
```

- [ ] **Step 4: 改造 `executeForSession` 的移动分支**

把 `real-car.js:265-285` 的分支替换为：

```js
if (method === "forward" || method === "backward") {
  const distance = positiveNumber(value, 0.1, 500, "移动距离");
  session.elapsedMs += 1000;
  if (session.elapsedMs > 1200000) throw new Error("本次实车动作累计超过 1200 秒，请分段运行。");
  session.commanded = true;
  hooks.log?.(`真实小车：${method === "forward" ? "前进" : "后退"} ${Math.round(distance)} cm（已发送指令，未获得设备动作确认）。`);
  await session.transport.move(method === "forward" ? "up" : "down", {
    speed: session.settings.moveSpeed, distance, signal: session.controller.signal
  });
  return null;
}
if (["left_angle", "right_angle", "left_90", "right_90"].includes(method)) {
  const degrees = method.endsWith("_90") ? 90 : positiveNumber(value, 1, 360, "转向角度");
  session.elapsedMs += 1000;
  if (session.elapsedMs > 1200000) throw new Error("本次实车动作累计超过 1200 秒，请分段运行。");
  session.commanded = true;
  hooks.log?.(`真实小车：${method.startsWith("left") ? "左转" : "右转"} ${Math.round(degrees)}°（已发送指令，未获得设备动作确认）。`);
  await session.transport.move(method.startsWith("left") ? "left" : "right", {
    speed: session.settings.turnSpeed, angle: degrees, signal: session.controller.signal
  });
  return null;
}
```

保留 `forwardSeconds/backwardSeconds/left/right/grab/release` 原有逻辑不变（旧草稿兼容）。

- [ ] **Step 5: 删除 `app.js` 的实车 cm/angle 拒绝**

删除 `app.js:6743-6744`：

```js
const oldMovement = workspace.getAllBlocks(false).some(...);
if (oldMovement) { ... return; }
```

- [ ] **Step 6: 运行测试**

Run: `node --test tests/real-car.test.js`
Expected: PASS

- [ ] **Step 7: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 实车支持厘米/角度：real-car.js 新增 Transport.move(distance/angle)+1s 等待无额外 stop，app.js 移除仅按秒限制；补充 real-car 测试"
```

---

## Task 2: 顶栏常驻直行/转弯速度

**Files:**
- Modify: `index.html:30-40`
- Modify: `styles.css`（顶栏速度样式）
- Modify: `app.js`（无需改读取逻辑，`real-car.js` 已读 `#realMoveSpeed`/`#realTurnSpeed`）

- [ ] **Step 1: 移动输入框**

从 `#realConnectionPanel` 删除两个 `real-speed-label` 标签，在 `topbar-actions` 的 `run-target-picker` 之后加入：

```html
<div class="topbar-speed" aria-label="实车速度">
  <label>直行<input id="realMoveSpeed" data-real-setting type="number" min="0" max="50" step="1" value="30" aria-label="实车直行速度"></label>
  <label>转弯<input id="realTurnSpeed" data-real-setting type="number" min="0" max="50" step="1" value="30" aria-label="实车转弯速度"></label>
</div>
```

- [ ] **Step 2: 添加样式**

```css
.topbar-speed { display: flex; align-items: center; gap: 8px; }
.topbar-speed label { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted, #9fb3c8); }
.topbar-speed input { width: 48px; padding: 4px 6px; border-radius: 6px; border: 1px solid rgba(125, 211, 252, .28); background: rgba(9, 22, 40, .72); color: inherit; }
```

- [ ] **Step 3: 验证**

Run: `npm run check`
Expected: 无语法错误；`#realMoveSpeed`/`#realTurnSpeed` 在 `index.html` 中仍各出现一次。

---

## Task 3: 主函数（robot_start）与旧草稿迁移

**Files:**
- Create: `workspace-migration.js`
- Modify: `app.js:2026-2075`（载入迁移）、`app.js:2213-2255`（结构检查）、`app.js:2257-2266`（只生成主函数）、`app.js:1379`（积木定义）、`index.html:242`（主函数分类）
- Create: `tests/workspace-migration.test.js`
- Modify: `package.json`

- [ ] **Step 1: 写失败测试**

`tests/workspace-migration.test.js`：

```js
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
  assert.equal(result.legacyModel, "tennis");
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/workspace-migration.test.js`
Expected: FAIL，`Cannot find module '../workspace-migration.js'`

- [ ] **Step 3: 实现 `workspace-migration.js`**

```js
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
      if (mapped === "robot_vision_sees" || mapped === "robot_vision_detect") {
        item.fields = { TARGET: "全部" };
      } else {
        item.fields = { TARGET: "全部" };
        item.inputs = {};
      }
    }));
    return { snapshot: next, legacyModel };
  }

  function blockPosition(block) {
    return [Number(block.x) || 0, Number(block.y) || 0];
  }

  function isCandidate(block) {
    return block && !PROCEDURE_TYPES.has(block.type)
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
    const source = snapshot && typeof snapshot === "object" ? clone(snapshot) : {};
    const container = source.blocks && typeof source.blocks === "object" ? source.blocks : { languageVersion: 0, blocks: [] };
    source.blocks = container;
    if (!Array.isArray(container.blocks)) container.blocks = [];
    if (container.blocks.some(block => block.type === "robot_start")) return source;

    const candidates = container.blocks
      .filter(isCandidate)
      .slice()
      .sort((a, b) => { const [ax, ay] = blockPosition(a); const [bx, by] = blockPosition(b); return ay - by || ax - bx; });
    const main = { type: "robot_start", x: 40, y: 40 };
    if (candidates.length) {
      const firstX = Math.min(...candidates.map(item => blockPosition(item)[0]));
      const firstY = Math.min(...candidates.map(item => blockPosition(item)[1]));
      main.x = firstX;
      main.y = firstY - 100;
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/workspace-migration.test.js`
Expected: PASS

- [ ] **Step 5: 注册主函数积木与生成器**

`app.js` `defineBlocks()` 开头加入：

```js
Blockly.Blocks.robot_start = {
  init() {
    this.appendDummyInput().appendField("当程序开始");
    this.appendStatementInput("DO").appendField("执行");
    this.setColour("#f59e0b");
    this.setTooltip("程序只执行主函数里的积木；主函数外的积木不会运行");
  }
};
Blockly.JavaScript.robot_start = block => Blockly.JavaScript.statementToCode(block, "DO");
```

- [ ] **Step 6: 载入时迁移**

`app.js` 中新增：

```js
function mainProgramBlock() {
  return workspace.getTopBlocks(true).filter(block => block.type === "robot_start")[0] || null;
}
function migrateWorkspaceSnapshot(snapshot) {
  const legacy = globalThis.BlocklyWorkspaceMigration.migrateLegacyBlocks(snapshot);
  if (legacy.legacyModel) {
    try { localStorage.setItem("chenlongRealVisionModel", legacy.legacyModel); } catch {}
    const input = document.querySelector("#realVisionModel");
    if (input) input.value = legacy.legacyModel;
  }
  return globalThis.BlocklyWorkspaceMigration.ensureMainFunctionSnapshot(legacy.snapshot);
}
```

把 `applyBlocklyWorkspace` 改为：

```js
function applyBlocklyWorkspace(snapshot) {
  blocklyWorkspaceHydrating = true;
  Blockly.Events.disable();
  try {
    workspace.clear();
    Blockly.serialization.workspaces.load(migrateWorkspaceSnapshot(snapshot), workspace);
  } finally { Blockly.Events.enable(); blocklyWorkspaceHydrating = false; }
  updateCode();
  blocklyWorkspaceInitialSignature = currentBlocklyWorkspaceSignature();
}
```

- [ ] **Step 7: 只生成主函数代码**

替换 `generateBlocklyCode`：

```js
function generateBlocklyCode(withExecutionHighlight = false) {
  const generator = Blockly.JavaScript;
  const previousPrefix = generator.STATEMENT_PREFIX;
  const main = mainProgramBlock();
  const disabled = [];
  if (main) {
    workspace.getTopBlocks(true).forEach(block => {
      if (block === main || PROCEDURE_DEFINITION_TYPES.has(block.type) || block.outputConnection) return;
      if (!block.disabled) { block.disabled = true; disabled.push(block); }
    });
  }
  try {
    generator.STATEMENT_PREFIX = withExecutionHighlight ? EXECUTION_HIGHLIGHT_PREFIX : null;
    return generator.workspaceToCode(workspace);
  } finally {
    disabled.forEach(block => { block.disabled = false; });
    generator.STATEMENT_PREFIX = previousPrefix;
  }
}
```

- [ ] **Step 8: 重写结构检查**

替换 `inspectProgramStructure` 的 `roots` 相关逻辑：

```js
function inspectProgramStructure() {
  clearProgramStructureWarnings();
  if (!workspace) return { ok: false, message: "Blockly 工作区尚未准备好。" };

  const valueRoots = disconnectedValueRoots();
  if (valueRoots.length > 0) {
    const message = valueRoots.length === 1
      ? "这个数值、条件或文本积木没有连接，计算结果会被丢弃。请把它接到条件、数字输入或“输出”积木中。"
      : `有 ${valueRoots.length} 个数值、条件或文本积木没有连接，计算结果会被丢弃。请把它们接到条件、数字输入或“输出”积木中。`;
    setProgramStructureWarning(valueRoots, message);
    return { ok: false, message };
  }

  const mains = workspace.getTopBlocks(true).filter(block => blockCanRun(block) && block.type === "robot_start");
  if (mains.length === 0) {
    const message = "请把积木放入主函数：从“主函数”分类拖入“当程序开始”，再把动作积木接到它内部。";
    clearProgramStructureWarnings();
    return { ok: false, message };
  }
  if (mains.length > 1) {
    const message = "检测到多个主函数。程序只能有一个入口，请删除多余的主函数积木。";
    setProgramStructureWarning(mains, message);
    return { ok: false, message };
  }
  const main = mains[0];
  if (!main.getInputTargetBlock("DO")) {
    const message = "主函数是空的，请把动作积木放入主函数。";
    setProgramStructureWarning([main], message);
    return { ok: false, message };
  }
  const foreverWithTail = main.getDescendants(false).filter(block => block.type === "robot_forever" && block.getNextBlock?.());
  if (foreverWithTail.length > 0) {
    const message = "“持续巡逻”不会自然结束，它后面连接的积木无法执行。请把这些积木移到巡逻内部或巡逻前面。";
    setProgramStructureWarning(foreverWithTail.flatMap(block => [block, block.getNextBlock()]), message);
    return { ok: false, message };
  }
  return { ok: true, roots: [main] };
}
```

- [ ] **Step 9: 添加工具箱分类**

`index.html` 的 `<xml id="toolbox">` 最前面加入：

```html
<category name="主函数" colour="#f59e0b">
  <block type="robot_start"></block>
</category>
```

- [ ] **Step 10: 语法与测试**

Run: `npm run check && npm test`
Expected: PASS

- [ ] **Step 11: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 增加主函数 robot_start：load 时自动把旧顶层语句包进主函数（workspace-migration.js 纯 JSON 迁移），generator 只生成主函数内代码，结构检查改为校验唯一非空主函数"
```

---

## Task 4: 本机快照与导入导出

**Files:**
- Create: `snapshot-store.js`
- Modify: `index.html`（工具栏、弹窗、文件输入）
- Modify: `styles.css`
- Modify: `app.js`（UI 编排）
- Create: `tests/snapshot-store.test.js`
- Modify: `package.json`

- [ ] **Step 1: 写失败测试**

`tests/snapshot-store.test.js`：

```js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const store = require("../snapshot-store.js");

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.has(key) ? data.get(key) : null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
}

test("snapshots are isolated by task and capped at 30", () => {
  const storage = memoryStorage();
  for (let index = 0; index < 35; index += 1) store.save(storage, "task-a", { name: `S${index}`, workspace: { n: index } }, index);
  store.save(storage, "task-b", { name: "B", workspace: { n: 1 } }, 1);
  const a = store.list(storage, "task-a");
  assert.equal(a.length, 30);
  assert.equal(a[0].name, "S34");
  assert.equal(a.at(-1).name, "S5");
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
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/snapshot-store.test.js`
Expected: FAIL，`Cannot find module '../snapshot-store.js'`

- [ ] **Step 3: 实现 `snapshot-store.js`**

```js
"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BlocklySnapshotStore = api;
})(typeof globalThis === "object" ? globalThis : this, () => {
  const KEY_PREFIX = "chenlongBlocklySnapshots/v1";
  const MAX_SNAPSHOTS = 30;
  const PROGRAM_FORMAT = "chenlong-blockly-program";
  const PROGRAM_VERSION = 1;

  const keyFor = taskId => `${KEY_PREFIX}/${taskId}`;
  const clone = value => JSON.parse(JSON.stringify(value));

  function read(storage, taskId) {
    try {
      const parsed = JSON.parse(storage.getItem(keyFor(taskId)) || "[]");
      return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.id === "string" && item.workspace && typeof item.workspace === "object") : [];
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
      name: String(name || "").trim() || `快照 ${entries.length + 1}`,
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
    target.name = String(name || "").trim() || target.name;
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/snapshot-store.test.js`
Expected: PASS

- [ ] **Step 5: 工具栏与弹窗 HTML**

`index.html` 的 `workspace-save-tools` 内加入：

```html
<button id="saveSnapshotButton" type="button" title="保存当前积木快照"><i data-lucide="camera"></i><span>保存快照</span></button>
<button id="snapshotHistoryButton" type="button" title="查看快照历史"><i data-lucide="history"></i><span>快照历史</span></button>
<button id="exportProgramButton" type="button" title="导出积木程序 JSON"><i data-lucide="download"></i><span>导出</span></button>
<button id="importProgramButton" type="button" title="导入积木程序 JSON"><i data-lucide="upload"></i><span>导入</span></button>
<input id="importProgramFile" type="file" accept="application/json,.json" hidden>
```

`</main>` 之前加入弹窗：

```html
<div id="snapshotDialog" class="snapshot-dialog" hidden aria-modal="true" role="dialog" aria-labelledby="snapshotDialogTitle">
  <div class="snapshot-dialog-card">
    <header><strong id="snapshotDialogTitle">快照历史</strong><button id="closeSnapshotDialog" type="button" aria-label="关闭">×</button></header>
    <p id="snapshotEmpty" hidden>当前任务还没有快照。</p>
    <div id="snapshotList" class="snapshot-list"></div>
  </div>
</div>
<div id="appToast" class="app-toast" role="status" aria-live="polite" hidden></div>
```

- [ ] **Step 6: 样式**

```css
.snapshot-dialog { position: fixed; inset: 0; z-index: 80; display: grid; place-items: center; background: rgba(3, 10, 20, .62); }
.snapshot-dialog[hidden] { display: none; }
.snapshot-dialog-card { width: min(720px, 92vw); max-height: 80vh; overflow: auto; border-radius: 14px; border: 1px solid rgba(125, 211, 252, .28); background: #0d1b2e; padding: 16px; }
.snapshot-dialog-card > header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.snapshot-list { display: grid; gap: 10px; }
.snapshot-item { border: 1px solid rgba(125, 211, 252, .18); border-radius: 10px; padding: 10px; background: rgba(9, 22, 40, .6); }
.snapshot-item > header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.snapshot-item pre { max-height: 180px; overflow: auto; margin: 8px 0 0; font-size: 11px; color: #a9c1d8; }
.snapshot-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.app-toast { position: fixed; top: 72px; left: 50%; transform: translateX(-50%); z-index: 90; padding: 8px 16px; border-radius: 999px; background: rgba(8, 25, 44, .94); border: 1px solid rgba(125, 211, 252, .35); color: #d6e9ff; }
.app-toast[hidden] { display: none; }
```

- [ ] **Step 7: 实现 `app.js` 快照 UI**

在 `saveBlocklyWorkspace` 之后加入：

```js
const SNAPSHOT_STORE = globalThis.BlocklySnapshotStore;
function showAppToast(message) {
  const toast = document.querySelector("#appToast");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showAppToast.timer);
  showAppToast.timer = setTimeout(() => { toast.hidden = true; }, 1800);
}
function currentTaskLabel() {
  return activeMission?.title || missions[blocklyWorkspaceDisplayedTaskId]?.title || "未命名任务";
}
function defaultSnapshotName() {
  const count = SNAPSHOT_STORE.list(localStorage, activeBlocklyWorkspaceTaskId()).length + 1;
  const now = new Date();
  return `快照 ${count} · ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}
function saveSnapshot() {
  const taskId = activeBlocklyWorkspaceTaskId();
  const workspaceSnapshot = normalizeBlocklyWorkspaceSnapshot(Blockly.serialization.workspaces.save(workspace));
  if (!workspaceSnapshot) { showAppToast("积木过大，无法保存快照"); return; }
  const name = prompt("快照名称", defaultSnapshotName());
  if (name === null) return;
  SNAPSHOT_STORE.save(localStorage, taskId, { name, workspace: workspaceSnapshot });
  showAppToast("快照已保存");
}
function previewSnapshotCode(workspaceSnapshot) {
  try {
    const temporary = new Blockly.Workspace();
    try {
      Blockly.serialization.workspaces.load(workspaceSnapshot, temporary);
      return Blockly.JavaScript.workspaceToCode(temporary).split("\n").slice(0, 20).join("\n") || "// 空程序";
    } finally { temporary.dispose(); }
  } catch { return "// 无法预览该快照"; }
}
function renderSnapshotList() {
  const taskId = activeBlocklyWorkspaceTaskId();
  const entries = SNAPSHOT_STORE.list(localStorage, taskId);
  const list = document.querySelector("#snapshotList");
  const empty = document.querySelector("#snapshotEmpty");
  if (!list) return;
  if (empty) empty.hidden = entries.length > 0;
  list.replaceChildren(...entries.map(entry => {
    const item = document.createElement("article");
    item.className = "snapshot-item";
    const header = document.createElement("header");
    const name = document.createElement("strong");
    name.textContent = entry.name;
    name.title = "点击重命名";
    name.addEventListener("click", () => {
      const next = prompt("重命名快照", entry.name);
      if (next === null) return;
      SNAPSHOT_STORE.rename(localStorage, taskId, entry.id, next);
      renderSnapshotList();
    });
    const actions = document.createElement("div");
    actions.className = "snapshot-actions";
    const load = document.createElement("button");
    load.type = "button"; load.textContent = "载入";
    load.addEventListener("click", () => {
      if (!confirm(`载入快照“${entry.name}”？当前工作区会被覆盖。`)) return;
      applyBlocklyWorkspace(entry.workspace);
      captureBlocklyWorkspace(taskId);
      renderSnapshotList();
      showAppToast("快照已载入");
    });
    const view = document.createElement("button");
    view.type = "button"; view.textContent = "预览";
    const deleteButton = document.createElement("button");
    deleteButton.type = "button"; deleteButton.textContent = "删除";
    deleteButton.addEventListener("click", () => {
      if (!confirm(`删除快照“${entry.name}”？`)) return;
      SNAPSHOT_STORE.remove(localStorage, taskId, entry.id);
      renderSnapshotList();
    });
    actions.append(load, view, deleteButton);
    header.append(name, actions);
    const preview = document.createElement("pre");
    preview.hidden = true;
    view.addEventListener("click", () => {
      if (preview.hidden) preview.textContent = previewSnapshotCode(entry.workspace);
      preview.hidden = !preview.hidden;
      view.textContent = preview.hidden ? "预览" : "收起";
    });
    item.append(header, preview);
    return item;
  }));
}
function openSnapshotDialog() { renderSnapshotList(); document.querySelector("#snapshotDialog").hidden = false; }
function closeSnapshotDialog() { document.querySelector("#snapshotDialog").hidden = true; }
function exportProgramFile() {
  const workspaceSnapshot = normalizeBlocklyWorkspaceSnapshot(Blockly.serialization.workspaces.save(workspace));
  if (!workspaceSnapshot) { showAppToast("积木过大，无法导出"); return; }
  const program = SNAPSHOT_STORE.exportProgram(workspaceSnapshot, {
    taskId: activeBlocklyWorkspaceTaskId(),
    taskLabel: currentTaskLabel()
  });
  const blob = new Blob([JSON.stringify(program, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `blockly-${activeBlocklyWorkspaceTaskId()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showAppToast("程序已导出");
}
async function importProgramFile(file) {
  if (!file) return;
  try {
    const program = SNAPSHOT_STORE.parseProgram(await file.text());
    if (!confirm("导入程序会覆盖当前工作区，继续？")) return;
    applyBlocklyWorkspace(program.workspace);
    captureBlocklyWorkspace(activeBlocklyWorkspaceTaskId());
    showAppToast("程序已导入");
  } catch (error) { showAppToast(error.message); }
}
```

- [ ] **Step 8: 绑定按钮**

在初始化区（`runButton.addEventListener` 附近）加入：

```js
document.querySelector("#saveSnapshotButton")?.addEventListener("click", saveSnapshot);
document.querySelector("#snapshotHistoryButton")?.addEventListener("click", openSnapshotDialog);
document.querySelector("#closeSnapshotDialog")?.addEventListener("click", closeSnapshotDialog);
document.querySelector("#snapshotDialog")?.addEventListener("click", event => {
  if (event.target.id === "snapshotDialog") closeSnapshotDialog();
});
document.querySelector("#exportProgramButton")?.addEventListener("click", exportProgramFile);
document.querySelector("#importProgramButton")?.addEventListener("click", () => document.querySelector("#importProgramFile").click());
document.querySelector("#importProgramFile")?.addEventListener("change", event => {
  void importProgramFile(event.target.files?.[0]);
  event.target.value = "";
});
```

- [ ] **Step 9: 更新 `package.json`**

`check` 脚本追加 `node --check snapshot-store.js && node --check workspace-migration.js`。

- [ ] **Step 10: 验证**

Run: `npm run check && npm test`
Expected: PASS

- [ ] **Step 11: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 增加本机快照与导入导出：snapshot-store.js 按任务隔离/30 条上限/格式校验，index.html 工具栏与弹窗，app.js 实现保存/重命名/载入/删除/预览/JSON 导入导出"
```

---

## Task 5: 广阳岛综合任务 1

**Files:**
- Modify: `guangyang-map-config.js:15-45`, `guangyang-map-config.js:108-133`
- Modify: `guangyang-scoring.js:26-30`
- Modify: `app.js:127-248`（missions），新增工厂
- Modify: `index.html:124-126`
- Create: `tests/map-config.test.js`

- [ ] **Step 1: 写失败测试**

`tests/map-config.test.js`：

```js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const maps = require("../guangyang-map-config.js");
const scoring = require("../guangyang-scoring.js");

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

test("final task efficiency is 120s/600s and old tasks keep theirs", () => {
  assert.deepEqual(scoring.EFFICIENCY_BY_TASK["GYI-FINAL-01"], { targetMs: 120000, maximumMs: 600000 });
  for (const taskId of ["GYI-PRIMARY-01", "GYI-PRIMARY-02", "GYI-PRIMARY-03"]) {
    assert.deepEqual(scoring.EFFICIENCY_BY_TASK[taskId], { targetMs: 120000, maximumMs: 600000 });
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/map-config.test.js`
Expected: FAIL，`task is undefined`

- [ ] **Step 3: 配置任务与布局**

`guangyang-map-config.js` 的 `TASKS` 追加：

```js
"GYI-FINAL-01": Object.freeze({
  key: "guangyangFinal1", level: 4, name: "广阳岛综合任务1",
  checkpoints: 0, targets: 1, distractors: 2, obstacles: 0, objects: 1,
  checkpointLabels: Object.freeze([])
})
```

`DEFAULT_LAYOUTS` 追加：

```js
"GYI-FINAL-01": freezeLayout({
  checkpoints: [],
  targets: [[-9.8687, -6.7181]], storage: [-10.7336, -8.0772],
  distractors: [[-8.0772, 5.4826], [-2.4865, -4.4015]], obstacles: []
})
```

把 `normalizeLayout` 的四行改为按任务分别取数量：

```js
checkpoints: pointList(value.checkpoints, task.checkpoints, "途径点"),
targets: pointList(value.targets, task.targets ?? task.objects, "目标物"),
storage: point(value.storage, "目标点"),
distractors: pointList(value.distractors, task.distractors ?? task.objects, "混淆物"),
obstacles: pointList(value.obstacles, task.obstacles ?? task.objects, "障碍物")
```

- [ ] **Step 4: 评分策略**

`guangyang-scoring.js` 的 `EFFICIENCY_BY_TASK` 追加：

```js
"GYI-FINAL-01": Object.freeze({ targetMs: 120000, maximumMs: 600000 })
```

- [ ] **Step 5: 新增任务工厂与注册**

`app.js` 在 `createPrimaryGuangyangMission` 之后加入：

```js
function createGuangyangFinalMission() {
  const taskId = "GYI-FINAL-01";
  const task = PRIMARY_GUANGYANG_MAPS.TASKS[taskId];
  const layout = PRIMARY_GUANGYANG_MAPS.defaultLayout(taskId);
  const start = primaryGuangyangPixelToWorld(593, 164);
  const packages = [
    ...layout.targets.map(([x, z], index) => ({ id: `${taskId}-target-${index + 1}`, role: "target", x, z })),
    ...layout.distractors.map(([x, z], index) => ({ id: `${taskId}-distractor-${index + 1}`, role: "distractor", x, z }))
  ];
  return {
    taskId,
    mapVariantId: "map-01",
    mapRevision: null,
    mapDigest: null,
    title: task.name,
    text: `${layout.targets.length} 个目标物、${layout.distractors.length} 个混淆物；把目标物送到存放点并移走混淆物后返回起点。`,
    environment: "guangyang",
    mapStyle: "basic",
    mapSize: PRIMARY_GUANGYANG_MAP.width,
    start: [start[0], start[1], Math.PI],
    obstacles: [...layout.obstacles],
    packages,
    landmarks: { targets: layout.targets, distractors: layout.distractors, storage: layout.storage },
    checkpointLabels: [],
    goal: [...start],
    showGuidePath: false,
    completion: {
      type: "composite",
      checkpointSource: "guidePath",
      goalRadius: 1.05,
      checkpointRadius: 1.05,
      deliveryRadius: 0.95,
      packageRadius: 0.28,
      minimumRoadEdgeClearance: 0.2
    },
    guidePath: [[...start]]
  };
}
```

`missions` 末尾追加：

```js
guangyangFinal1: createGuangyangFinalMission()
```

- [ ] **Step 6: 下拉选项**

`index.html` 在 `guangyang3` 后加入：

```html
<option value="guangyangFinal1">广阳岛综合任务1</option>
```

- [ ] **Step 7: 验证**

Run: `npm run check && npm test`
Expected: PASS

- [ ] **Step 8: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 新增大赛版广阳岛综合任务1（GYI-FINAL-01）：map-config 支持按任务配置各物体数量，scoring 补 120s/600s 效率策略，app.js 新增工厂与下拉项"
```

---

## Task 6: 摄像头感知与自动巡线统一

**Files:**
- Rewrite: `real-board.js`
- Modify: `real-car.js:96-100`（settings 增加 model）、`real-car.js:254-258`（路由）
- Modify: `app.js:1694-1718`（视觉积木）、`app.js:3327-3349`（工具箱）、`app.js:6563-6585`（实车 API）、`app.js:7664-7665`（注册）
- Modify: `index.html`（巡线积木、识别模型输入）

- [ ] **Step 1: 重写 `real-board.js`**

保留 `preload`、`number`、`model`、`request`、`delay`，删除 `registerBlocks`/`category`；导出：

```js
const methods = new Set(["followLine"]);
const visionMethods = new Set(["sees", "count", "detect", "observe", "direction", "centered", "near", "approach"]);
```

`execute` 负责 `followLine`（原实现不变，读取 `session.settings`）。

新增 `executeVision`：

```js
async function boxesFor(session, confidence) {
  const name = model(session.settings.model);
  if (!session.boardCameraOpened) {
    await session.transport.request(`${session.settings.address}/api/camera/open`, { method: "POST", signal: session.controller.signal });
    session.boardCameraOpened = true;
  }
  const result = await request(session, `/detect?model=${encodeURIComponent(name)}&conf=${confidence}&iou=0.45`);
  return (Array.isArray(result?.boxes) ? result.boxes : []).filter(box =>
    [box.x1, box.x2, box.y1, box.y2].every(Number.isFinite));
}

function directionOf(box) {
  const offset = (box.x1 + box.x2) / 2 - 320;
  return offset > 12 ? "左" : offset < -12 ? "右" : "中间";
}

async function executeVision(session, method, args) {
  if (method === "approach") {
    const size = 320;
    session.commanded = true;
    try {
      await request(session, "/demo/init", { method: "POST", body: {
        action: "approach", model: model(session.settings.model), target_size: size,
        speed: Math.round(session.settings.moveSpeed * 70 / 50),
        turn_speed: Math.round(session.settings.turnSpeed * 70 / 50),
        mode: "once", wait: false
      } });
      const deadline = performance.now() + 300000;
      while (performance.now() < deadline) {
        const result = await request(session, "/demo/status");
        if (result?.state === "done") return true;
        if (["failed", "aborted", "idle"].includes(result?.state)) throw new Error(result.message || result.error || "小车自动靠近未完成。");
        await delay(200, session.controller.signal);
      }
      throw new Error("自动靠近超过 5 分钟。");
    } finally { await request(session, "/demo/stop", { method: "POST", independent: true }); }
  }
  const confidence = number(args[1] ?? 0.6, 0.01, 0.99, "置信度");
  const boxes = await boxesFor(session, confidence);
  if (method === "sees") return boxes.length > 0;
  if (method === "count") return boxes.length;
  if (method === "detect" || method === "observe") return boxes;
  if (method === "direction") return boxes.length ? directionOf(boxes[0]) : "未发现";
  if (method === "centered") return boxes.some(box => directionOf(box) === "中间");
  if (method === "near") return boxes.some(box => directionOf(box) === "中间" && box.x2 - box.x1 >= 320);
  if (method === "distance_to") return null;
  throw new Error("不支持的摄像头指令。");
}
```

导出：`root.RealBoard = { methods, visionMethods, execute, executeVision, preload };`

- [ ] **Step 2: `real-car.js` 增加模型设置与路由**

`settings` 返回对象加入：

```js
model: $("realVisionModel")?.value?.trim() || "tennis",
```

`init` 中设置输入值：

```js
if ($("realVisionModel")) $("realVisionModel").value = stored("chenlongRealVisionModel", "tennis");
```

`applyRobotIpButton` 保存时加入 `save("chenlongRealVisionModel", value.model)`。

`executeForSession` 开头替换 RealBoard 路由：

```js
if (method === "followLine") return globalThis.RealBoard.execute(session, method, args);
if (VISION_METHODS.has(method) && session.settings.source === "robot" && globalThis.RealBoard?.visionMethods.has(method)) {
  return globalThis.RealBoard.executeVision(session, method, args);
}
```

- [ ] **Step 3: `app.js` 积木定义**

- 删除 `real-board.js` 的 `robot_board_*` 定义依赖后，在 `defineBlocks` 中新增：

```js
Blockly.Blocks.robot_follow_line = {
  init() {
    this.appendDummyInput().appendField("实车自动巡线至路口 / 线尾");
    this.appendValueInput("BASE").setCheck("Number").appendField("基础速度 %");
    this.appendValueInput("KP").setCheck("Number").appendField("KP");
    this.appendValueInput("MAX_CORRECTION").setCheck("Number").appendField("最大修正 %");
    this.setPreviousStatement(true);
    this.setNextStatement(true);
    this.setColour("#1177cc");
    this.setTooltip("使用小车摄像头自动巡线；需要小车端支持巡线 SDK");
  }
};
Blockly.JavaScript.robot_follow_line = block => {
  const base = Blockly.JavaScript.valueToCode(block, "BASE", Blockly.JavaScript.ORDER_NONE) || "24";
  const kp = Blockly.JavaScript.valueToCode(block, "KP", Blockly.JavaScript.ORDER_NONE) || "0.05";
  const maxCorrection = Blockly.JavaScript.valueToCode(block, "MAX_CORRECTION", Blockly.JavaScript.ORDER_NONE) || "2";
  return `await robot.followLine(${base}, ${kp}, ${maxCorrection});\n`;
};
```

- 视觉积木保持现有 target + confidence；将 `robot_vision_approach` 的生成器改为只传目标与置信度风格（实车使用连接面板模型/速度）：

```js
Blockly.JavaScript.robot_vision_approach = block => {
  const target = JSON.stringify(block.getFieldValue("TARGET"));
  return `await robot.approach(${target});\n`;
};
```

同时删除 `robot_vision_approach` 的 `DISTANCE_CM`/`MAX_STEPS` 输入，改为：

```js
Blockly.Blocks.robot_vision_approach = {
  init() {
    this.appendDummyInput().appendField("自动靠近").appendField(new Blockly.FieldDropdown(visionTargets), "TARGET");
    this.setPreviousStatement(true);
    this.setNextStatement(true);
    this.setColour("#c026d3");
    this.setTooltip("使用实车摄像头自动靠近目标；模型、速度在连接面板设置");
  }
};
```

- [ ] **Step 4: `app.js` 实车 API 映射**

`makeRealRobotApi` 改为：

```js
for (const method of ["forward", "backward", "forwardSeconds", "backwardSeconds", "wait", "grab", "release", "followLine", ...VISION_METHODS]) {
  api[method] = (...args) => execute(method, args);
}
api.turn = (dir, seconds) => execute(dir === "left" ? "left" : "right", [seconds]);
api.turnAngle = (dir, degrees) => execute(dir === "left" ? "left_angle" : "right_angle", [degrees]);
```

- [ ] **Step 5: 工具箱**

`index.html`：
- 在「小车移动」分类末尾加入 `robot_follow_line`（带 BASE/KP/MAX_CORRECTION 默认值）。
- `robot_vision_approach` 移除 DISTANCE_CM/MAX_STEPS。
- 连接面板加入：

```html
<label class="real-speed-label">识别模型<input id="realVisionModel" data-real-setting value="tennis" aria-label="小车识别模型" title="小车端 YOLO 模型名"></label>
```

- `app.js` 的 `updateToolboxForMission` 删除实车替换逻辑与 `GUANGYANG_ONLY_TOOLBOX_CATEGORIES` 对摄像头感知的保留特判，简化为：

```js
function updateToolboxForMission(key) {
  if (!workspace) return;
  const toolboxXml = document.querySelector("#toolbox");
  if (!toolboxXml) return;
  workspace.updateToolbox(toolboxXml);
}
```

（`key` 参数保留以兼容调用点。）

- [ ] **Step 6: 删除 `RealBoard.registerBlocks()` 调用**

`app.js:7665` 删除该行；保留 `RealBoard.preload()`。

- [ ] **Step 7: 旧积木迁移接线**

Task 3 的 `migrateWorkspaceSnapshot` 已调用 `migrateLegacyBlocks`；确认 `#realVisionModel` 在迁移后可见并赋值。

- [ ] **Step 8: 验证**

Run: `npm run check && npm test`
Expected: PASS

- [ ] **Step 9: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 摄像头/巡线积木与大赛版对齐：real-board.js 去掉积木注册改为检测执行器，real-car 路由小车摄像头到 /api/detect，follow_line 并入小车移动，识别模型移到连接面板，旧 robot_board_* 自动迁移"
```

---

## Task 7: 计时运行

**Files:**
- Modify: `index.html`（按钮与显示）
- Modify: `styles.css`
- Modify: `app.js`（runProgram 计时状态、按钮绑定、重置清零）

- [ ] **Step 1: HTML**

顶栏 `runButton` 之后加入：

```html
<button id="timedRunButton" type="button" title="从起点固定 1× 运行并计时；不保存、不计分"><i data-lucide="timer"></i><span>计时运行</span></button>
<span id="timedRunDisplay" class="timed-run-display" hidden>00:00.000</span>
```

- [ ] **Step 2: 样式**

```css
.timed-run-display { font-family: ui-monospace, Consolas, monospace; font-size: 13px; padding: 4px 8px; border-radius: 6px; background: rgba(9, 22, 40, .72); border: 1px solid rgba(125, 211, 252, .28); }
.timed-run-display[hidden] { display: none; }
```

- [ ] **Step 3: 计时状态**

`app.js` 变量区加入：

```js
let timedRun = null;
let timedRunClock = 0;
function formatTimedRun(ms) {
  const safe = Math.max(0, Math.floor(ms));
  const minutes = String(Math.floor(safe / 60000)).padStart(2, "0");
  const seconds = String(Math.floor(safe % 60000 / 1000)).padStart(2, "0");
  const millis = String(safe % 1000).padStart(3, "0");
  return `${minutes}:${seconds}.${millis}`;
}
function renderTimedRun(value = null) {
  const display = document.querySelector("#timedRunDisplay");
  if (!display) return;
  const text = value ?? (timedRun ? formatTimedRun(performance.now() - timedRun.startedAt) : null);
  display.hidden = text === null;
  if (text !== null) display.textContent = text;
}
function startTimedRun() {
  timedRun = { startedAt: performance.now() };
  clearInterval(timedRunClock);
  timedRunClock = setInterval(() => renderTimedRun(), 100);
  renderTimedRun(0);
}
function finishTimedRun(elapsedMs = null) {
  if (!timedRun) return;
  const value = elapsedMs ?? performance.now() - timedRun.startedAt;
  timedRun = null;
  clearInterval(timedRunClock);
  timedRunClock = 0;
  renderTimedRun(formatTimedRun(value));
}
function resetTimedRun() {
  timedRun = null;
  clearInterval(timedRunClock);
  timedRunClock = 0;
  renderTimedRun();
}
```

- [ ] **Step 4: runProgram 接入**

- `runProgram` 开头参数解析后，将请求倍速改为：

```js
const requestedPlaybackRate = options.timed ? 1
  : runMode === "debug"
    ? BLOCKLY_SIMULATION_CLOCK.normalizePlaybackRate(options.playbackRate ?? debugPlaybackRate)
    : 1;
```

- 在 `activeRun = context;` 之后（约 6775 行）加入：

```js
if (options.timed) startTimedRun();
```

- 在 `finally` 内、`context.resolveDone()` 之前加入：

```js
if (options.timed) {
  finishTimedRun(context.target === "sim" ? Math.max(0, Number(context.logicalElapsedMs) || 0) : null);
}
```

- 所有提前 return 的分支不会启动计时；若 `options.timed` 且提前返回，确保 `resetTimedRun()` 不误清旧成绩——保持旧成绩不变。

- [ ] **Step 5: 按钮与重置**

```js
document.querySelector("#timedRunButton")?.addEventListener("click", () => void runProgram({
  runMode: "debug",
  playbackRate: 1,
  timed: true
}));
```

`updateRunControls` 加入：

```js
const timedButton = document.querySelector("#timedRunButton");
if (timedButton) {
  timedButton.disabled = transitioning || active || targetSelect?.value === "real" && false;
  timedButton.querySelector("span").textContent = context && options =>
```
（简化：`timedButton.disabled = transitioning || active;`）

`resetButton` 的点击处理开头加入 `resetTimedRun();`。

- [ ] **Step 6: 验证**

Run: `npm run check && npm test`
Expected: PASS

- [ ] **Step 7: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 增加计时运行：顶栏按钮固定 1×，模拟器用逻辑用时、实车用墙钟，结束/停止停表、重置清零，不保存不计分"
```

---

## Task 8: 最终验证

- [x] **Step 1: 全量语法与单测**

Run: `npm run check && npm test`
Expected: 全部 PASS

结果（2026-11-07 复验）：`npm run check` 通过；`npm test` 22/22 通过。

- [x] **Step 2: 启动服务做浏览器冒烟**

Run: `npm start`
浏览器检查（本机未安装 Playwright，改用 headless Chrome + CDP 冒烟脚本，结果全部通过）：
- 新功能 13 项检查全过：主函数注册/默认存在、旧草稿迁移、只生成主函数代码、快照存取与导入导出往返、广阳岛任务 1 载入、实车视觉/巡线方法、计时运行显示。
- 补充 7 项检查全过：14 个场景可切换、广阳岛任务 1 评分面板显示、顶栏直行/转弯速度输入可用、厘米/角度/巡线积木存在、空主函数提示、计时重置后隐藏。
1. 新建任务默认出现「当程序开始」。
2. 旧草稿（含多个顶层语句）自动进入主函数。
3. 主函数为空时点运行提示「主函数是空的」。
4. 顶部直行/转弯输入可用；切换真实小车后厘米/角度积木仍存在。
5. 保存快照、重命名、载入、删除、预览、导出、导入。
6. 下拉出现「广阳岛综合任务1」，布局与大赛版任务 1 一致，评分面板显示。
7. 摄像头感知积木可用；本机摄像头识别测试仍可用；实车巡线积木在「小车移动」。
8. 计时运行显示用时，重置后消失。
9. 原 13 个场景可切换，草稿按任务恢复。

- [x] **Step 3: 记录开发日志**

```bash
node ~/.claude/session-log/session-log.mjs log "本地 Blockly 7 项功能补齐完成并通过 npm check/test 与浏览器冒烟：实车厘米角度、主函数、快照导入导出、广阳岛任务1、视觉/巡线统一、顶栏速度、计时运行"
```

---

## 自检

- **规格覆盖：** 7 项需求分别对应 Task 1、3、4、5、6、2、7。
- **无占位符：** 每个代码步骤均给出可直接落地的代码；仅 Task 7 Step 5 中 `updateRunControls` 的简化说明以最终一行实现为准。
- **类型一致性：** `Transport.move(action, options)`、`RealBoard.executeVision(session, method, args)`、`snapshot-store` 五个导出、`workspace-migration` 两个主要导出在相关任务中命名一致。
