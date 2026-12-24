"use strict";
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
let playwright;
try { playwright = require("playwright"); }
catch {
  const candidates = [process.env.PLAYWRIGHT_MODULE_PATH,
    path.resolve(path.dirname(process.execPath), "..", "node_modules", "playwright"),
    path.join(require("node:os").homedir(), ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "node", "node_modules", "playwright")].filter(Boolean);
  playwright = require(candidates.find(candidate => fs.existsSync(candidate)) || "playwright");
}
const { createServer } = require("../server.js");
const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH1cAAAAASUVORK5CYII=";
const number = (name, value) => `<value name="${name}"><shadow type="math_number"><field name="NUM">${value}</field></shadow></value>`;
const print = text => `<block type="text_print"><value name="TEXT"><shadow type="text"><field name="TEXT">${text}</field></shadow></value></block>`;
const move = (dir, cm) => `<block type="robot_move"><field name="DIR">${dir}</field>${number("SECONDS", cm)}</block>`;
const vision = type => `<block type="text_print"><value name="TEXT"><block type="robot_vision_${type}"><field name="TARGET">全部</field>${number("CONFIDENCE", 0.6)}</block></value></block>`;
const chain = (...blocks) => blocks.reduceRight((next, block) => next ? block.replace(/<\/block>$/, `<next>${next}</next></block>`) : block, "");

(async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    const executablePath = [process.env.CHENLONG_BROWSER_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(candidate => candidate && fs.existsSync(candidate));
    browser = await playwright.chromium.launch({ executablePath, headless: true, args: ["--enable-webgl", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ["camera"] });
    await context.addInitScript(() => {
      localStorage.setItem("chenlongCameraSource", "local");
      localStorage.setItem("chenlongRobotBaseUrl", "http://robot.test");
      localStorage.setItem("chenlongRealStopHazard", "1");
    });
    const page = await context.newPage();
    const errors = [], calls = [], checks = [];
    let failStop = false, holdApproach = false;
    page.on("pageerror", error => errors.push(error.message));
    // All physical endpoints are mocked. No command reaches a real vehicle.
    await page.route(/^https?:\/\/robot\.test\//, async route => {
      const url = new URL(route.request().url());
      calls.push({ protocol: url.protocol, path: url.pathname, action: url.searchParams.get("action"), time: url.searchParams.get("time"), speed: url.searchParams.get("speed"), method: route.request().method(), body: route.request().postData() });
      if (failStop && url.searchParams.get("action") === "stop") { await route.abort("failed"); return; }
      await route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, contentType: url.pathname.endsWith("/stream") ? "image/png" : "application/json", body: url.pathname.endsWith("/stream") ? Buffer.from(pixel, "base64") : JSON.stringify(url.pathname === "/api/detect" ? { boxes: [{ x1: 120, y1: 20, x2: 220, y2: 160 }] } : url.pathname === "/api/demo/status" ? { state: holdApproach ? "running" : "done" } : {}) });
    });
    await page.goto(origin, { waitUntil: "load" });
    await page.waitForFunction(() => typeof workspace !== "undefined" && workspace && document.querySelector("#targetSelect").options.length === 2);
    async function program(xml) {
      await page.evaluate(xml => {
        Blockly.Events.disable();
        try { workspace.clear(); Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(`<xml>${xml}</xml>`), workspace); }
        finally { Blockly.Events.enable(); }
        updateCode(); captureBlocklyWorkspace();
      }, xml);
    }
    async function run() { await page.evaluate(() => runProgram({ runMode: "debug", playbackRate: 8 })); }
    await program(print("simulation-draft"));
    const pose = await page.evaluate(() => ({ ...robotPose }));
    await page.selectOption("#targetSelect", "real");
    await page.waitForFunction(() => RealCar.isReal && !runControlBusy && document.querySelector("#localCameraStream").srcObject && CarVision.getStatus().ready, null, { timeout: 60000 });
    assert.equal(await page.locator("#primaryScoreHud").count(), 0);
    assert.equal(await page.locator("#missionCard").isVisible(), false);
    assert.equal(await page.locator(".state-grid").isVisible(), false);
    assert.equal(await page.locator("#debugSpeedButton").isDisabled(), true);
    assert.equal(await page.evaluate(() => activeBlocklyWorkspaceTaskId()), "real-camera");
    const categories = await page.evaluate(() => workspace.getToolbox().getToolboxItems().map(item => item.getName?.()));
    assert.ok(categories.includes("摄像头感知"));
    assert.ok(!categories.includes("导航传感") && !categories.includes("道路控制"));
    checks.push("real mode / camera toolbox / no fake telemetry or scores / fixed 1x");

    await program(vision("detect"));
    await run();
    assert.match(await page.locator("#runtimeFeedbackValue").textContent(), /^\[/);
    assert.equal(calls.filter(call => call.path === "/api/control").length, 0);
    checks.push("camera perception block awaits actual webcam recognition");

    await page.locator("#robotBaseUrl").fill("invalid/address");
    await run();
    assert.equal(await page.locator("#runtimeFeedbackLabel").textContent(), "程序输出");
    await page.locator("#robotBaseUrl").fill("http://robot.test");
    checks.push("local webcam works without a physical address or calibration");

    await page.evaluate(() => {
      window.qaOriginalDetections = CarVision.getDetections;
      CarVision.getDetections = () => ["左", "中间"].map(direction => ({ label: "红球", category: "target", direction, confidence: 0.99, stable: true, capturedAt: Date.now() }));
    });
    await program('<block type="text_print"><value name="TEXT"><block type="math_arithmetic"><field name="OP">ADD</field><value name="A"><block type="robot_vision_count"><field name="TARGET">目标物</field></block></value>' + number("B", 1) + '</block></value></block>');
    await run();
    assert.equal(await page.locator("#runtimeFeedbackValue").textContent(), "3");
    await program('<block type="text_print"><value name="TEXT"><block type="robot_vision_sees"><field name="TARGET">目标物</field></block></value></block>');
    await run();
    assert.equal(await page.locator("#runtimeFeedbackValue").textContent(), "true");
    checks.push("nested camera values await results and see a centered target among multiple detections");

    await program(vision("detect"));
    await page.evaluate(() => {
      CarVision.getDetections = () => [{ label: "目标物", category: "target", confidence: 0.99, stable: true, capturedAt: Date.now() - 5000 }];
    });
    await run();
    assert.equal(await page.locator("#runtimeFeedbackValue").textContent(), "[]");
    await page.evaluate(() => { CarVision.getDetections = window.qaOriginalDetections; });
    checks.push("expired detections are discarded");

    await program(move("forward", 10));
    await run();
    assert.match(await page.locator("#runtimeFeedbackValue").textContent(), /本机摄像头.*不向小车发送/);
    assert.equal(calls.filter(call => call.path === "/api/control").length, 0);
    checks.push("local webcam cannot dispatch motion commands");

    await page.evaluate(() => { window.qaVideoTrack = document.querySelector("#localCameraStream").srcObject.getVideoTracks()[0]; });
    await page.selectOption("#cameraSourceSelect", "robot");
    await page.waitForFunction(() => document.querySelector("#cameraStream").naturalWidth > 0);
    assert.equal(await page.evaluate(() => window.qaVideoTrack.readyState), "ended");
    assert.ok(calls.some(call => call.path === "/api/camera/open" && call.method === "POST"));
    checks.push("camera source switch releases webcam and opens car stream");

    await program(chain(move("forward", 0.1), move("backward", 0.05), '<block type="robot_turn_right">' + number("SECONDS", 0.1) + '</block>'));
    await page.click('#protocolToggle button[data-protocol="https"]');
    await page.waitForFunction(() => document.querySelector("#cameraStream").src.startsWith("https://robot.test/"));
    assert.ok(calls.some(call => call.path === "/api/camera/open" && call.protocol === "https:"));
    await page.click('#protocolToggle button[data-protocol="http"]');
    await page.waitForFunction(() => document.querySelector("#cameraStream").src.startsWith("http://robot.test/"));
    await page.locator("#realMoveSpeed").fill("23");
    await page.locator("#realTurnSpeed").fill("17");
    assert.equal(await page.locator("#debugSpeedButton").isVisible(),false);
    assert.equal(await page.locator("#realConnectionPanel").evaluate(el => Boolean(el.closest(".topbar"))),true);
    checks.push("topbar controls switch HTTP/HTTPS, hide real 1x and use independent speeds");
    const from = calls.length;
    await run();
    const commands = calls.slice(from).filter(call => call.path === "/api/control");
    assert.deepEqual(commands.filter(call => call.action !== "stop").map(call => [call.action, call.time, call.speed]), [["up", "100", "23"], ["down", "50", "23"], ["right", "100", "17"]]);
    assert.equal(commands.at(-1).action, "stop");
    assert.deepEqual(await page.evaluate(() => robotPose), pose);
    checks.push("seconds-based drive and turn / hardware protocol / final stop / no simulated motion");

    await program('<block type="robot_move"><field name="DIR">forward</field>' + number("SECONDS", 0.1) + '</block>');
    const legacyStart = calls.length;
    await run();
    assert.equal(calls.slice(legacyStart).find(call => call.action === "up").time, "100");
    checks.push("legacy movement blocks preserve seconds instead of interpreting them as cm");

    assert.ok(categories.includes("实车巡线与识别"));
    await page.evaluate(() => RealBoard.preload());
    const sdk = await page.evaluate(async () => { const module = await import("./lane/src/junction_follower.mjs"); return typeof module.createJunctionFollower; });
    assert.equal(sdk, "function");
    await program('<block type="text_print"><value name="TEXT"><block type="robot_board_detect"><field name="MODEL">tennis</field></block></value></block>');
    await run();
    assert.match(await page.locator("#runtimeFeedbackValue").textContent(), /x1/);
    assert.ok(calls.some(call => call.path === "/api/detect"));
    checks.push("board model detection uses device JSON and SDK modules preload locally");

    await program('<block type="robot_board_approach"><field name="MODEL">tennis</field>' + number("SPEED",30) + number("TURN_SPEED",30) + number("BOX_WIDTH",320) + '</block>');
    const approachStart = calls.length;
    await run();
    const approachCalls = calls.slice(approachStart);
    const init = approachCalls.find(call => call.path === "/api/demo/init");
    assert.deepEqual(JSON.parse(init.body), {action:"approach",model:"tennis",target_size:320,speed:42,turn_speed:42,mode:"once",wait:false});
    assert.ok(approachCalls.some(call => call.path === "/api/demo/stop"));
    checks.push("board approach uses original demo protocol and stops its task on completion");

    holdApproach = true;
    const abortApproachStart = calls.length;
    await page.click("#runButton");
    const approachDeadline = Date.now()+10000;
    while (!calls.slice(abortApproachStart).some(call=>call.path==="/api/demo/status")) {
      if(Date.now()>approachDeadline)throw new Error("approach did not start");
      await page.waitForTimeout(20);
    }
    await page.click("#stopButton");
    await page.waitForFunction(()=>!activeRun&&!runControlBusy&&!RealCar.busy);
    assert.ok(calls.slice(abortApproachStart).some(call=>call.path==="/api/demo/stop"));
    holdApproach = false;
    checks.push("stop cancels a running board approach and sends demo stop");

    await page.evaluate(() => {
      window.qaOriginalLaneStart = BlocklyLaneFollow.start;
      BlocklyLaneFollow.start = options => {
        window.qaLaneOptions = {baseUrl:options.baseUrl,base:options.base,kp:options.kp,maxCorrection:options.maxCorrection};
        return {run: async () => ({reachedJunction:true,stopConfirmed:true}),stop:async () => { window.qaLaneStopped=true; }};
      };
    });
    await program('<block type="robot_follow_line">' + number("BASE",24) + number("KP",0.05) + number("MAX_CORRECTION",2) + '</block>');
    await run();
    assert.deepEqual(await page.evaluate(() => window.qaLaneOptions), {baseUrl:"http://robot.test",base:24,kp:0.05,maxCorrection:2});
    assert.equal(await page.evaluate(() => window.qaLaneStopped),true);
    assert.equal(await page.locator("#laneFollowCanvas").isVisible(),false);
    checks.push("line-follow block passes parameters to source SDK and releases preview overlay");
    await page.evaluate(() => {
      BlocklyLaneFollow.start = options => ({
        run: () => new Promise((resolve,reject) => {window.qaLaneRunning=true;options.signal.addEventListener("abort",()=>reject(new Error("cancelled")),{once:true});}),
        stop: async () => {window.qaLaneAbortStopped=true;}
      });
    });
    await page.click("#runButton");
    await page.waitForFunction(() => window.qaLaneRunning);
    await page.click("#stopButton");
    await page.waitForFunction(() => !activeRun && !runControlBusy && !RealCar.busy);
    assert.equal(await page.evaluate(() => window.qaLaneAbortStopped),true);
    await page.evaluate(() => {BlocklyLaneFollow.start=window.qaOriginalLaneStart;});
    checks.push("stop cancels line-follow SDK before another program may start");

    await program('<block type="text_print"><value name="TEXT"><block type="robot_road_state"></block></value></block>');
    const unsupportedStart = calls.length;
    await run();
    assert.match(await page.locator("#runtimeFeedbackValue").textContent(), /road_state/);
    assert.equal(calls.slice(unsupportedStart).filter(call => call.action && call.action !== "stop").length, 0);
    checks.push("unsupported simulation navigation is rejected before hardware execution");

    await program(chain(move("forward", 100), move("backward", 50)));
    const stopStart = calls.length;
    await page.click("#runButton");
    await page.waitForFunction(() => activeRun?.target === "real");
    const deadline = Date.now() + 10000;
    while (!calls.slice(stopStart).some(call => call.action === "up")) {
      if (Date.now() > deadline) throw new Error("Timed out waiting for mocked motion");
      await page.waitForTimeout(20);
    }
    assert.equal(await page.locator("#targetSelect").isDisabled(), true);
    assert.equal(await page.locator("#pauseButton").isDisabled(), true);
    await page.click("#stopButton");
    await page.waitForFunction(() => !activeRun && !runControlBusy && !RealCar.busy, null, { timeout: 15000 });
    assert.ok(calls.slice(stopStart).some(call => call.action === "stop"));
    assert.equal(calls.slice(stopStart).some(call => call.action === "down"), false);
    checks.push("stop aborts current motion and prevents following blocks");

    failStop = true;
    await page.click("#stopButton");
    await page.waitForFunction(() => RealCar.stopFailed && !runControlBusy && !RealCar.busy);
    assert.equal(await page.locator("#runButton").isDisabled(), false);
    assert.equal(await page.locator("#runButton span").textContent(), "重连后运行");
    await program(print("recovered-run"));
    const failedRecoveryStart = calls.length;
    await run();
    assert.equal(calls.slice(failedRecoveryStart).some(call => call.action && call.action !== "stop"),false);
    assert.match(await page.locator("#runtimeFeedbackValue").textContent(), /停止指令仍未发送成功/);
    failStop = false;
    await run();
    assert.equal(await page.locator("#runtimeFeedbackValue").textContent(), "recovered-run");
    assert.equal(await page.evaluate(() => realStopHazard || RealCar.stopFailed), false);
    checks.push("run retries failed stop and continues only after successful reconnection");

    failStop = true;
    await page.click("#stopButton");
    await page.waitForFunction(()=>RealCar.stopFailed && !RealCar.busy && !runControlBusy);
    failStop = false;
    const addressRetryStart = calls.length;
    await page.locator("#robotBaseUrl").fill("https://robot.test");
    await page.click("#applyRobotIpButton");
    await page.waitForFunction(()=>!realStopHazard&&!RealCar.stopFailed&&!RealCar.busy);
    assert.ok(calls.slice(addressRetryStart).some(call=>call.action==="stop"&&call.protocol==="https:"));
    await page.locator("#robotBaseUrl").fill("http://robot.test");
    await page.click("#applyRobotIpButton");
    await page.waitForFunction(()=>document.querySelector("#cameraStream").src.startsWith("http://robot.test/"));
    checks.push("confirming corrected connection retries a manual failed stop using the new protocol");

    const idleStart = calls.length;
    failStop = true;
    await page.evaluate(() => {Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});document.dispatchEvent(new Event("visibilitychange"));delete document.hidden;});
    await page.waitForTimeout(150);
    assert.equal(calls.slice(idleStart).some(call=>call.action==="stop"),false);
    assert.equal(await page.evaluate(() => realStopHazard || RealCar.stopFailed),false);
    failStop = false;
    await page.click("#openRealCameraButton");
    await page.waitForFunction(()=>document.querySelector("#cameraStream").naturalWidth>0);
    checks.push("hiding an idle page does not create a false stop-failure lock");

    await program(print("real-draft"));
    await page.selectOption("#targetSelect", "sim");
    await page.waitForFunction(() => !RealCar.isReal && !runControlBusy && !appShell.classList.contains("is-real-target"));
    assert.match(await page.evaluate(() => generateBlocklyCode(false)), /simulation-draft/);
    assert.equal(await page.evaluate(() => workspace.getToolbox().getToolboxItems().some(item => item.getName?.() === "实车巡线与识别")),false);
    assert.equal(await page.locator("#realCameraView").isVisible(), false);
    assert.equal(await page.locator("#missionCard").isVisible(), true);
    assert.ok(calls.some(call => call.path === "/api/camera/close"));
    checks.push("return to simulation restores draft, task UI and releases car camera");

    await page.selectOption("#targetSelect", "real");
    await page.waitForFunction(() => RealCar.isReal && !RealCar.busy && !runControlBusy);
    assert.match(await page.evaluate(() => generateBlocklyCode(false)), /real-draft/);
    await page.selectOption("#cameraSourceSelect", "local");
    await page.waitForFunction(() => document.querySelector("#localCameraStream").srcObject && CarVision.getStatus().ready);
    await page.screenshot({ path: path.join(require("node:os").tmpdir(), "blockly-real-car-test.png") });
    await page.evaluate(() => { window.qaVideoTrack = document.querySelector("#localCameraStream").srcObject.getVideoTracks()[0]; });
    await page.click("#closeRealCameraButton");
    assert.equal(await page.evaluate(() => window.qaVideoTrack.readyState), "ended");
    assert.equal(await page.evaluate(() => document.querySelector("#localCameraStream").srcObject), null);
    checks.push("real draft restores and closing webcam releases tracks");
    assert.deepEqual(errors, []);
    await context.close();

    const denied = await browser.newContext();
    await denied.addInitScript(() => {
      localStorage.setItem("chenlongCameraSource", "local");
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    });
    const deniedPage = await denied.newPage();
    await deniedPage.goto(origin, { waitUntil: "load" });
    await deniedPage.selectOption("#targetSelect", "real");
    await deniedPage.waitForFunction(() => document.querySelector("#realCameraStatus").textContent.includes("未获得摄像头权限"));
    checks.push("camera permission denial gives a visible retryable error");
    await denied.close();
    console.log(JSON.stringify({ passed: checks.length, checks, pageErrors: errors, device: "mocked; no physical vehicle used" }, null, 2));
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
