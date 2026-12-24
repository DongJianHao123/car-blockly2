"use strict";

(function installRealCar(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RealCar = api;
})(globalThis, () => {
  const ACTIONS = new Set(["up", "down", "left", "right", "stop", "grab", "release"]);
  const VISION_METHODS = new Set(["sees", "count", "detect", "near", "centered", "direction", "distance_to", "observe", "approach"]);

  function normalizeAddress(value) {
    const raw = String(value || "").trim();
    if (!raw) throw new Error("请填写小车 IP 或 HTTP/HTTPS 地址。");
    let url;
    try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`); }
    catch { throw new Error("小车地址无效，例如 http://192.168.4.1。"); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password
      || url.search || url.hash || url.pathname !== "/") {
      throw new Error("小车地址只填写 HTTP/HTTPS 主机和端口，不填写路径、账号或查询参数。");
    }
    return url.origin;
  }

  function positiveNumber(value, min, max, label) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max) throw new Error(`${label}需在 ${min}～${max} 之间。`);
    return number;
  }

  function abortError() { const error = new Error("已停止实车程序。"); error.name = "AbortError"; return error; }

  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(abortError()); return; }
      const finish = () => { signal?.removeEventListener("abort", stop); resolve(); };
      const timer = setTimeout(finish, ms);
      const stop = () => { clearTimeout(timer); signal.removeEventListener("abort", stop); reject(abortError()); };
      signal?.addEventListener("abort", stop, { once: true });
    });
  }

  class Transport {
    constructor({ address, fetcher = globalThis.fetch.bind(globalThis), sleep = wait } = {}) {
      this.address = normalizeAddress(address);
      this.fetcher = fetcher;
      this.sleep = sleep;
      this.stopFailed = false;
    }
    async request(url, { method = "GET", signal, keepalive = false } = {}) {
      if (signal?.aborted) throw abortError();
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const timeout = setTimeout(abort, 4000);
      try {
        return await this.fetcher(url, { method, mode: "no-cors", credentials: "omit", cache: "no-store", signal: controller.signal, keepalive });
      } finally { clearTimeout(timeout); signal?.removeEventListener("abort", abort); }
    }
    async command(action, timeMs = null, speed = 50, options = {}) {
      if (!ACTIONS.has(action)) throw new Error("不支持的实车动作。");
      const url = new URL(`${this.address}/api/control`);
      url.searchParams.set("action", action);
      url.searchParams.set("speed", String(Math.round(positiveNumber(speed, 0, 100, "速度"))));
      if (timeMs !== null) url.searchParams.set("time", String(Math.ceil(positiveNumber(timeMs, 0, 120000, "单次动作毫秒数"))));
      await this.request(url.href, options);
    }
    async stop({ keepalive = false } = {}) {
      try { await this.command("stop", 0, 50, { keepalive }); this.stopFailed = false; return true; }
      catch { this.stopFailed = true; return false; }
    }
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
    async motion(action, ms, speed, signal) {
      try { await this.command(action, ms, speed, { signal }); await this.sleep(ms, signal); }
      finally {
        const stopped = await this.stop();
        if (!stopped) throw new Error("停止指令未能发送，请检查网络并现场确认小车状态。");
      }
    }
  }

  let hooks = {}, mediaStream = null, robotCamera = null, cameraGeneration = 0, cameraIntent = 0, cameraMessage = "摄像头尚未打开";
  let run = null, lastTransport = null, realMode = false, transitionBusy = false, stopping = 0;
  const $ = id => document.getElementById(id);
  const stored = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
  const save = (key, value) => { try { localStorage.setItem(key, String(value)); } catch {} };
  const notify = () => hooks.onState?.();
  const source = () => $("cameraSourceSelect")?.value || "robot";
  let protocol = "http";
  function setProtocol(value) {
    protocol = value === "https" ? "https" : "http";
    document.querySelectorAll("#protocolToggle button").forEach(button => { const active = button.dataset.protocol === protocol; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); });
  }
  function robotAddress() {
    const raw = $("robotBaseUrl").value.trim();
    return normalizeAddress(/^https?:\/\//i.test(raw) ? raw : protocol + "://" + raw);
  }
  const settings = ({ localOnly = false } = {}) => localOnly && source() === "local" ? { source: "local" } : ({ address: robotAddress(),
    moveSpeed: positiveNumber($("realMoveSpeed").value, 0, 50, "直行速度"),
    turnSpeed: positiveNumber($("realTurnSpeed").value, 0, 50, "转弯速度"),
    model: $("realVisionModel")?.value?.trim() || "tennis",
    cmPerSecond: 15.625,
    turn90Ms: 500, source: source() });

  function status(message, error = false) {
    cameraMessage = message;
    if ($("realCameraStatus")) { $("realCameraStatus").textContent = message; $("realCameraStatus").dataset.error = String(error); }
  }

  function releaseMedia() {
    const stream = mediaStream;
    mediaStream = null;
    stream?.getTracks().forEach(track => track.stop());
    if ($("localCameraStream")) { $("localCameraStream").pause(); $("localCameraStream").srcObject = null; $("localCameraStream").hidden = true; }
  }

  function clearOverlay() { $("realCameraOverlay")?.getContext("2d")?.clearRect(0, 0, 640, 640); }

  function updateVision(info = {}) {
    if (!realMode) return;
    status(info.error || info.status || "摄像头已打开，等待识别结果", Boolean(info.error));
    const objects = globalThis.CarVision?.getDetections?.() || [];
    const list = $("realCameraDetections");
    if (list) list.replaceChildren(...objects.map(object => {
      const item = document.createElement("li");
      item.textContent = `${object.label} · ${object.direction || "中间"} · ${Math.round(object.confidence * 100)}%`;
      return item;
    }));
    const context = $("realCameraOverlay")?.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, 640, 640);
    context.lineWidth = 3; context.strokeStyle = "#67e8f9"; context.fillStyle = "#67e8f9"; context.font = "18px sans-serif";
    for (const object of objects) if (object.box) {
      const box = object.box;
      context.strokeRect(box.x, box.y, box.width, box.height);
      context.fillText(object.label, Math.max(2, box.x), Math.max(20, box.y - 5));
    }
  }

  async function stopCamera({ preserveIntent = false } = {}) {
    if (!preserveIntent) cameraIntent += 1;
    const generation = ++cameraGeneration;
    globalThis.CarVision?.stop?.();
    releaseMedia();
    $("cameraStream")?.removeAttribute("src");
    if ($("cameraStream")) $("cameraStream").hidden = true;
    clearOverlay();
    $("realCameraDetections")?.replaceChildren();
    const previous = robotCamera;
    robotCamera = null;
    if (previous) await previous.request(`${previous.address}/api/camera/close`, { method: "POST", keepalive: true }).catch(() => {});
    if (generation === cameraGeneration) status("摄像头已关闭");
  }

  async function startCamera() {
    if (!realMode || run || transitionBusy) return;
    const intent = ++cameraIntent;
    await stopCamera({ preserveIntent: true });
    if (!realMode || intent !== cameraIntent) return;
    const generation = ++cameraGeneration;
    const selectedSource = source();
    status(selectedSource === "local" ? "正在申请本机摄像头权限…" : "正在打开小车摄像头…");
    try {
      if (selectedSource === "local") {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("浏览器不能使用摄像头，请通过 localhost 或 HTTPS 在 Chrome/Edge 打开。");
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (!realMode || generation !== cameraGeneration || source() !== "local") { stream.getTracks().forEach(track => track.stop()); return; }
        mediaStream = stream;
        const video = $("localCameraStream");
        video.hidden = false; video.srcObject = stream;
        await video.play();
        if (generation !== cameraGeneration || !realMode) { stream.getTracks().forEach(track => track.stop()); return; }
        globalThis.CarVision.start(video, updateVision);
        stream.getVideoTracks().forEach(track => track.addEventListener("ended", () => {
          if (mediaStream === stream) { globalThis.CarVision.stop(); status("本机摄像头已断开，请重新打开。", true); }
        }, { once: true }));
      } else {
        const transport = new Transport({ address: robotAddress() });
        await transport.request(`${transport.address}/api/camera/open`, { method: "POST" });
        if (!realMode || generation !== cameraGeneration || source() !== "robot") {
          await transport.request(`${transport.address}/api/camera/close`, { method: "POST" }).catch(() => {}); return;
        }
        robotCamera = transport;
        const image = $("cameraStream");
        image.hidden = false;
        image.src = `${transport.address}/api/camera/stream?fps=20&t=${Date.now()}`;
        globalThis.CarVision.start(image, updateVision);
      }
    } catch (error) {
      if (generation !== cameraGeneration) return;
      releaseMedia();
      const reason = error.name === "NotAllowedError" ? "未获得摄像头权限，请在浏览器中允许后重试。"
        : error.name === "NotFoundError" ? "未找到可用摄像头。" : error.message;
      globalThis.CarVision?.cameraError?.(reason);
      status(reason, true);
    }
  }

  async function cameraObjects(confidence = 0.6, session = run) {
    const started = performance.now();
    while (realMode && performance.now() - started < 8000) {
      if (!session || run !== session || session.controller.signal.aborted) throw abortError();
      const vision = globalThis.CarVision?.getStatus?.();
      if (vision?.source === "camera" && vision.fresh && vision.ready) return globalThis.CarVision.getDetections()
        .filter(item => item.confidence >= confidence && item.stable !== false
          && (!item.capturedAt || Date.now() - item.capturedAt <= 1800));
      if (vision?.error) throw new Error(vision.error);
      await wait(80, session.controller.signal);
    }
    throw new Error(cameraMessage || "摄像头识别尚未就绪，请先打开摄像头。");
  }

  function matches(target, object) {
    if (target == null || ["全部", "all"].includes(target)) return true;
    const categories = { target: "target", 目标物: "target", obstacle: "obstacle", 障碍物: "obstacle", distractor: "distractor", 混淆物: "distractor", "storage-zone": "storage-zone", 存放点: "storage-zone", "cleanup-zone": "cleanup-zone", 清理点: "cleanup-zone" };
    if (object.source === "teaching" && object.label === target) return true;
    return object.category === categories[target] || [object.label, ...(object.aliases || [])].includes(target);
  }

  function observation(object) {
    return { category: object.category || "target", categoryLabel: object.label, name: object.label, label: object.label,
      direction: object.direction || "中间", distanceCm: Number.isFinite(object.distance) ? Math.round(object.distance * 12.5) : null,
      confidence: object.confidence, near: Boolean(object.near), stable: object.stable !== false };
  }

  async function visionQuery(method, args, session) {
    if (method === "approach") {
      if (session.settings.source === "local") throw new Error("本机摄像头仅用于识别测试，不执行实车自动靠近。");
      const steps = Math.min(100, Math.max(1, Number(args[2]) || 60));
      for (let index = 0; index < steps; index += 1) {
        const object = (await cameraObjects(0.6, session)).find(item => matches(args[0], item));
        if (!object) return false;
        const centered = object.direction === "中间";
        const distance = observation(object).distanceCm;
        if (centered && (object.near || (distance !== null && args[1] != null && distance <= args[1]))) return true;
        if (centered && distance === null) { hooks.log?.("实车目标没有可靠的距离估计，自动靠近已停止。"); return false; }
        session.commanded = true;
        await session.transport.motion(centered ? "up" : object.direction === "左" ? "left" : "right",
          centered ? Math.min(400, 2000 / (session.settings.cmPerSecond * 0.6)) : 120, 30, session.controller.signal);
        globalThis.CarVision.kick();
        await wait(800, session.controller.signal);
      }
      return false;
    }
    const confidence = args[1] == null ? 0.6 : Number(args[1]);
    const objects = (await cameraObjects(confidence, session)).filter(item => matches(args[0], item));
    if (method === "observe" || method === "detect") return objects.map(observation);
    if (method === "count") return objects.length;
    const object = objects[0];
    if (method === "sees" || method === "centered") return objects.some(item => item.direction === "中间");
    if (method === "near") return objects.some(item => item.near && item.direction === "中间");
    if (method === "direction") return object?.direction || "未发现";
    if (method === "distance_to") return object ? observation(object).distanceCm : null;
    throw new Error("不支持的摄像头指令。");
  }

  async function executeForSession(session, method, args) {
    if (!session || run !== session || session.controller.signal.aborted) throw abortError();
    if (++session.calls > 3000) throw new Error("本次实车程序调用次数超过 3000 次，请检查循环。");
    if (method === "followLine") return globalThis.RealBoard.execute(session, method, args);
    if (VISION_METHODS.has(method) && session.settings.source === "robot" && globalThis.RealBoard?.visionMethods.has(method)) {
      return globalThis.RealBoard.executeVision(session, method, args);
    }
    if (VISION_METHODS.has(method)) return visionQuery(method, args, session);
    if (["mission", "task_state", "release_preview", "odometry", "road_state", "map_graph", "follow_road", "take_exit", "holding"].includes(method)) {
      throw new Error(`${method} 仅用于小岛仿真；当前实车接口未提供对应传感反馈。`);
    }
    const value = Number(args[0]);
    if (method === "wait") { await wait(positiveNumber(value, 0, 500, "等待秒数") * 1000, session.controller.signal); return null; }
    if (session.settings.source === "local") throw new Error("本机摄像头是识别测试模式，不向小车发送动作；请切换为小车摄像头后控制实车。");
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
    let action, ms;
    if (method === "forwardSeconds" || method === "backwardSeconds") {
      ms = positiveNumber(value, 0.01, 120, "行驶秒数") * 1000;
      action = method === "forwardSeconds" ? "up" : "down";
    } else if (["left", "right"].includes(method)) { action = method; ms = positiveNumber(value, 0.01, 120, "转向秒数") * 1000; }
    else if (method === "grab" || method === "release") { action = method; ms = method === "grab" ? 6000 : 2000; }
    else throw new Error(`实车模式不支持 ${method}。`);
    positiveNumber(ms, 0, 120000, "单次动作毫秒数");
    session.elapsedMs += ms;
    if (session.elapsedMs > 1200000) throw new Error("本次实车动作累计超过 1200 秒，请分段运行。");
    session.commanded = true;
    hooks.log?.(`真实小车：${action}，约 ${(ms / 1000).toFixed(2)} 秒（已发送指令，未获得设备动作确认）。`);
    if (action === "grab" || action === "release") {
      await session.transport.command(action, null, 50, { signal: session.controller.signal });
      await wait(ms, session.controller.signal);
    } else await session.transport.motion(action, ms, ["left", "right"].includes(action) ? session.settings.turnSpeed : session.settings.moveSpeed, session.controller.signal);
    return null;
  }

  function execute(method, args = []) {
    const session = run;
    const operation = executeForSession(session, method, args);
    if (session) {
      session.pending.add(operation);
      const finished = () => session.pending.delete(operation);
      operation.then(finished, finished);
    }
    return operation;
  }

  async function emergencyStop({ keepalive = false, force = true } = {}) {
    const session = run;
    session?.controller.abort();
    if (session?.commanded && session.transport) session.transport.commanded = true;
    const transport = session?.settings.source === "robot" ? session.transport : lastTransport?.commanded && lastTransport.stopFailed ? lastTransport : null;
    if (session?.settings.source === "local" || (!session && source() === "local")) return true;
    if (!transport && !force) return true;
    stopping += 1;
    notify();
    try {
      const active = transport || new Transport({ address: robotAddress() });
      lastTransport = active;
      const sent = await active.stop({ keepalive });
      hooks.onStop?.(!sent);
      hooks.log?.(sent ? "实车停止指令已发送；设备未回传动作确认。" : "实车停止指令发送失败，请检查网络并现场确认。");
      notify();
      return sent;
    } catch (error) { hooks.onStop?.(true); status(error.message, true); return false; }
    finally { stopping -= 1; notify(); }
  }

  return {
    Transport, normalizeAddress,
    get isReal() { return realMode; },
    get address() { return robotAddress(); },
    get busy() { return transitionBusy || stopping > 0; },
    get stopFailed() { return source() !== "local" && Boolean(lastTransport?.stopFailed); },
    init(callbacks) {
      hooks = callbacks;
      let address; try { address = new URL(normalizeAddress(stored("chenlongRobotBaseUrl", "http://192.168.4.1"))); } catch { address = new URL("http://192.168.4.1"); }
      const savedProtocol = stored("chenlongRobotProtocol", "");
      setProtocol(savedProtocol === "https" || savedProtocol === "http" ? savedProtocol : address.protocol.slice(0,-1));
      $("robotBaseUrl").value = address.host;
      $("realMoveSpeed").value = stored("chenlongRobotMoveSpeed", "30");
      $("realTurnSpeed").value = stored("chenlongRobotTurnSpeed", "30");
      if ($("realVisionModel")) $("realVisionModel").value = stored("chenlongRealVisionModel", "tennis");
      document.querySelectorAll("#protocolToggle button").forEach(button => button.addEventListener("click", () => {
        if (run) return;
        try { if (/^https?:\/\//i.test($("robotBaseUrl").value)) $("robotBaseUrl").value = new URL(normalizeAddress($("robotBaseUrl").value)).host; } catch {}
        const next = button.dataset.protocol === "https" ? "https" : "http";
        setProtocol(next); save("chenlongRobotProtocol", next);
        status(`协议已切换为 ${next.toUpperCase()}`);
        hooks.log?.(`小车请求协议已切换为 ${next.toUpperCase()}。`);
        if (realMode) void startCamera();
      }));
      $("cameraSourceSelect").value = stored("chenlongCameraSource", "robot") === "local" ? "local" : "robot";
      $("applyRobotIpButton").addEventListener("click", () => {
        try { const value = settings(); const parsed = new URL(value.address); setProtocol(parsed.protocol.slice(0,-1)); save("chenlongRobotProtocol", protocol); $("robotBaseUrl").value = parsed.host; save("chenlongRobotBaseUrl", value.address); save("chenlongRobotMoveSpeed", value.moveSpeed); save("chenlongRobotTurnSpeed", value.turnSpeed); save("chenlongRealVisionModel", value.model); status("设置已保存；打开小车摄像头可检查连接。"); if (realMode) { if (lastTransport?.stopFailed || hooks.needsStop?.()) void emergencyStop(); void startCamera(); } }
        catch (error) { status(error.message, true); }
      });
      $("cameraSourceSelect").addEventListener("change", () => { if (run) return; save("chenlongCameraSource", source()); notify(); if (realMode) void startCamera(); });
      $("openRealCameraButton").addEventListener("click", () => void startCamera());
      $("closeRealCameraButton").addEventListener("click", () => void stopCamera());
      $("cameraStream").addEventListener("error", () => { if (realMode && source() === "robot") { globalThis.CarVision?.cameraError?.("小车视频流不可读取，请检查地址、WiFi 及视频流 CORS 设置。"); status("小车摄像头连接失败，请检查地址、WiFi 及视频流 CORS 设置。", true); } });
      $("cameraStream").addEventListener("load", () => globalThis.CarVision?.kick?.());
    },
    async setMode(real) {
      if (transitionBusy) return;
      transitionBusy = true; notify();
      try {
        if (realMode && run?.commanded) await emergencyStop({ force: true });
        await stopCamera();
        realMode = Boolean(real);
      } finally { transitionBusy = false; notify(); }
      if (realMode) void startCamera();
    },
    startRun() {
      if (!realMode || transitionBusy || stopping || run) throw new Error("请等待实车模式准备完成。");
      if (this.stopFailed) throw new Error("上次停止指令发送失败，请先点击“停止”重新发送。");
      const value = settings({ localOnly: true });
      run = { settings: Object.freeze(value), transport: value.source === "robot" ? new Transport(value) : null, controller: new AbortController(), calls: 0, elapsedMs: 0, commanded: false, pending: new Set() };
      if (value.source === "robot") lastTransport = run.transport;
      this.setRunning(true);
    },
    async endRun() {
      const session = run;
      if (!session) return;
      session.controller.abort();
      await Promise.allSettled([...session.pending]);
      if (session.commanded && session.settings.source === "robot") await emergencyStop({ force: true });
      if (run === session) run = null;
      this.setRunning(false);
    },
    setRunning(active) {
      document.querySelectorAll("[data-real-setting]").forEach(input => { input.disabled = Boolean(active); });
    },
    execute, emergencyStop, startCamera, stopCamera
  };
});
