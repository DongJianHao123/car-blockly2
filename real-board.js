"use strict";
(function (root) {
  const methods = new Set(["followLine"]);
  const visionMethods = new Set(["sees", "count", "detect", "observe", "direction", "centered", "near", "approach"]);
  let loading;
  function preload() {
    if (!loading) loading = new Promise((resolve, reject) => {
      if (root.BlocklyLaneFollow) { resolve(); return; }
      const script = document.createElement("script"); script.src = "./lane-follow.js";
      script.onload = resolve; script.onerror = () => { script.remove(); loading = null; reject(new Error("巡线组件加载失败，请刷新后重试。")); };
      document.head.append(script);
    }).then(() => root.BlocklyLaneFollow.preload()).catch(error => { loading = null; throw error; });
    return loading;
  }
  function number(value, min, max, name) {
    const result = Number(value);
    if (!Number.isFinite(result) || result < min || result > max) throw new Error(`${name}需在 ${min}～${max} 之间。`);
    return result;
  }
  function model(value) { const result = String(value || "").trim(); if (!result || result.length > 128) throw new Error("请填写小车端模型名称。"); return result; }
  async function request(session, path, { method = "GET", body, independent = false } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (!independent) { if (session.controller.signal.aborted) throw new Error("程序已停止。"); session.controller.signal.addEventListener("abort", abort, { once: true }); }
    const timer = setTimeout(abort, 4000);
    try {
      const response = await fetch(`${session.settings.address}/api${path}`, { method, cache: "no-store", credentials: "omit", signal: controller.signal,
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      if (!response.ok) throw new Error(`小车接口返回 HTTP ${response.status}。`);
      return await response.json();
    } finally { clearTimeout(timer); session.controller.signal.removeEventListener("abort", abort); }
  }
  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new Error("程序已停止。")); return; }
      const abort = () => { clearTimeout(timer); reject(new Error("程序已停止。")); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
  async function execute(session, method, args) {
    if (session.settings.source !== "robot") throw new Error("实车巡线需要选择“小车摄像头”；本机摄像头仅用于识别测试。");
    const status = document.getElementById("realBoardStatus");
    const report = text => { if (status) status.textContent = text; };
    if (method !== "followLine") throw new Error("不支持的实车模块。");
    const base = number(args[0], 0, 100, "巡线基础速度"), kp = number(args[1], 0, 10, "KP"), maxCorrection = number(args[2], 0, 100, "最大修正");
    await preload();
    if (session.controller.signal.aborted) throw new Error("程序已停止。");
    const image = document.getElementById("cameraStream");
    if (!image.src) throw new Error("请先打开小车摄像头，再执行巡线。");
    if (new URL(image.src).origin !== session.settings.address) throw new Error("摄像头地址与本次小车地址不同，请应用设置并重新打开摄像头。");
    const canvas = document.getElementById("laneFollowCanvas"); canvas.hidden = false;
    session.commanded = true;
    const lane = root.BlocklyLaneFollow.start({ baseUrl: session.settings.address, canvas, cameraElement: image, base, kp, maxCorrection, signal: session.controller.signal,
      onState: state => report(`实车巡线：${state.phase || state.state || state.status || "准备中"}`),
      onFrame: ({ result, wheels }) => report(`巡线：${result.error === null ? "未识别路径" : "已识别路径"} · 偏差 ${result.error ?? "--"} · 左轮 ${wheels.left ?? "--"} / 右轮 ${wheels.right ?? "--"}`),
      onSamplerError: error => report(`摄像头采样失败，请检查 CORS：${error.message}`) });
    try { const result = await lane.run(); report(result.reachedLineEnd ? "巡线已到线尾并停车" : "巡线已结束并停车"); return result; }
    finally { try { await lane.stop(); } finally { canvas.hidden = true; } }
  }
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
      const name = String(args[0] ?? "").trim();
      if (!name || name.length > 128) throw new Error("自动靠近需要填写识别模型名称。");
      const speed = number(args[1] ?? session.settings.moveSpeed, 0, 50, "直行速度");
      const turnSpeed = number(args[2] ?? session.settings.turnSpeed, 0, 50, "转弯速度");
      const size = Math.round(number(args[3] ?? 320, 1, 2000, "目标框宽"));
      session.commanded = true;
      try {
        await request(session, "/demo/init", { method: "POST", body: {
          action: "approach", model: name, target_size: size,
          speed: Math.round(speed),
          turn_speed: Math.round(turnSpeed),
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
  root.RealBoard = { methods, visionMethods, execute, executeVision, preload };
})(globalThis);
