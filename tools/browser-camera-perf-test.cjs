"use strict";
// Camera performance / offline regression test.
//
// Launches the local server and headless Chrome with a fake webcam, switches the
// page to real-car mode + local camera, then verifies:
//   - YOLO inference is proxied to a worker (ort.env.wasm.proxy === true)
//   - no long task blocks the UI while the camera is running
//   - inference cadence is throttled (frames processed per 8s window)
//   - every request stays on the local server (no external network needed)
//
// Run: npm run test:perf
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createServer } = require("../server.js");

const CHROME = [process.env.CHENLONG_BROWSER_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(candidate => candidate && existsSync(candidate));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  if (!CHROME) throw new Error("找不到 Chrome/Edge。可设置 CHENLONG_BROWSER_PATH。");
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const debugPort = 9350;
  const profile = mkdtempSync(path.join(tmpdir(), "camera-perf-"));
  const chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    // Offline simulation: only 127.0.0.1 resolves; any external host fails.
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "about:blank"
  ], { stdio: "ignore" });

  let ws;
  try {
    const page = await waitForPage(debugPort);
    ws = await connect(page.webSocketDebuggerUrl);
    const requests = [], failedResponses = [], pageErrors = [];
    ws.events.on("Network.requestWillBeSent", params => requests.push(params.request.url));
    ws.events.on("Network.responseReceived", params => {
      if (params.response.status >= 400) failedResponses.push({ url: params.response.url, status: params.response.status });
    });
    ws.events.on("Runtime.exceptionThrown", params => pageErrors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text));
    ws.events.on("Log.entryAdded", params => {
      if (params.entry.level !== "error") return;
      // ONNX Runtime prints a benign CPU-vendor probe warning to stderr in
      // headless Chrome; it is not a page error.
      if (/onnxruntime|Unknown CPU vendor/i.test(params.entry.text || "")) return;
      pageErrors.push(params.entry.text);
    });
    await send(ws, "Runtime.enable");
    await send(ws, "Log.enable");
    await send(ws, "Network.enable");
    await send(ws, "Page.enable");
    // Use the local webcam from the first document so the page never tries the
    // default car address; this keeps the offline assertion about internet only.
    await send(ws, "Page.addScriptToEvaluateOnNewDocument", {
      source: `try { localStorage.setItem("chenlongCameraSource", "local"); } catch {}`
    });
    await send(ws, "Page.navigate", { url: `${origin}/` });

    await waitFor(ws, "typeof workspace !== 'undefined' && !!document.querySelector('#targetSelect') && document.querySelector('#targetSelect').options.length === 2", 60);
    await evaluate(ws, `(() => {
      document.querySelector('#targetSelect').value = 'real';
      document.querySelector('#targetSelect').dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(1500);
    await evaluate(ws, `(() => {
      const select = document.querySelector('#cameraSourceSelect');
      select.value = 'local';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);

    const ready = await evaluate(ws, `(async () => {
      const started = performance.now();
      while (performance.now() - started < 90000) {
        const status = globalThis.CarVision?.getStatus?.();
        if (status?.ready) return { ready: true, waitedMs: Math.round(performance.now() - started), status };
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      return { ready: false, status: globalThis.CarVision?.getStatus?.() };
    })()`);
    if (!ready.ready) throw new Error(`CarVision 未就绪：${JSON.stringify(ready.status)}`);

    const proxyConfig = await evaluate(ws, `({ proxy: window.ort?.env?.wasm?.proxy ?? null, numThreads: window.ort?.env?.wasm?.numThreads ?? null })`);
    const frameStart = await evaluate(ws, `({ frameId: CarVision.getStatus().frameId, at: performance.now() })`);
    await evaluate(ws, `(() => {
      window.__cameraLongTasks = [];
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) window.__cameraLongTasks.push(Math.round(entry.duration));
        }).observe({ entryTypes: ["longtask"] });
      } catch {}
      return true;
    })()`);
    await sleep(8000);
    const longTasks = await evaluate(ws, `window.__cameraLongTasks`);
    const frameEnd = await evaluate(ws, `({ frameId: CarVision.getStatus().frameId, at: performance.now() })`);

    const workerTargets = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json())
      .filter(target => target.type === "worker").map(target => target.title || target.url);
    const externalRequests = [...new Set(requests)].filter(url => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
        return parsed.hostname !== "127.0.0.1";
      } catch { return true; }
    });
    const stats = {
      longTasks: {
        count: longTasks.length,
        totalMs: longTasks.reduce((sum, value) => sum + value, 0),
        maxMs: longTasks.reduce((max, value) => Math.max(max, value), 0)
      },
      cadence: {
        frames: frameEnd.frameId - frameStart.frameId,
        seconds: Math.round((frameEnd.at - frameStart.at) / 100) / 10
      },
      proxyConfig,
      workerTargets,
      externalRequests,
      failedResponses,
      readyWaitedMs: ready.waitedMs
    };
    console.log(JSON.stringify(stats, null, 2));

    assert.equal(proxyConfig.proxy, true, "ORT wasm.proxy 应为 true");
    assert.ok(stats.longTasks.maxMs <= 100, `摄像头运行时不应有超过 100ms 的长任务，实际 ${stats.longTasks.maxMs}ms`);
    assert.ok(stats.longTasks.totalMs <= 500, `8 秒内长任务总时长应 ≤ 500ms，实际 ${stats.longTasks.totalMs}ms`);
    assert.ok(stats.cadence.frames >= 3, `8 秒内至少处理 3 帧，实际 ${stats.cadence.frames}`);
    assert.ok(stats.cadence.frames <= 9, `推理已降频，8 秒内不应超过 9 帧，实际 ${stats.cadence.frames}`);
    assert.deepEqual(externalRequests, [], "页面不应请求外部网络资源");
    assert.deepEqual(failedResponses, [], "本地资源不应加载失败");
    assert.deepEqual(pageErrors, [], "页面不应有未捕获错误");
    console.log("PASS camera perf / offline regression");
  } finally {
    ws?.socket?.close();
    chrome.kill();
    await sleep(400);
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function waitForPage(port) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(item => item.type === "page");
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error("Chrome DevTools endpoint not ready");
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  const events = {
    on(method, handler) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(handler);
    }
  };
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const callbacks = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) callbacks.reject(new Error(message.error.message));
      else callbacks.resolve(message.result);
    } else if (message.method) {
      for (const handler of listeners.get(message.method) || []) handler(message.params);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const messageId = ++id;
    pending.set(messageId, { resolve, reject });
    socket.send(JSON.stringify({ id: messageId, method, params }));
  });
  return { socket, send, events };
}

async function send(connection, method, params = {}) {
  return connection.send(method, params);
}

async function evaluate(connection, expression) {
  const result = await connection.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function waitFor(connection, expression, timeoutSeconds) {
  const started = Date.now();
  while (Date.now() - started < timeoutSeconds * 1000) {
    if (await evaluate(connection, expression).catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`等待超时：${expression}`);
}

main().then(() => { process.exitCode = 0; }).catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
