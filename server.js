"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ROOT = fs.realpathSync(__dirname);
const DEFAULT_PORT = 6180;
const PUBLIC_FILES = new Set(["index.html", "styles.css", "debug-run.css", "app.js", "guangyang-scoring.js", "guangyang-map-config.js", "blockly-navigation-core.js", "simulation-clock.js", "favicon.svg", "real-car.js", "real-board.js", "lane-follow.js", "vision.js", "vision-pixel-core.js", "snapshot-store.js", "workspace-migration.js"]);
const PUBLIC_DIRS = new Set(["vendor", "assets", "lane"]);
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".wasm": "application/wasm",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2"
};

function json(response, status, payload, head = false) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store"
  });
  response.end(head ? undefined : body);
}

function createServer() {
  return http.createServer(async (request, response) => {
    const head = request.method === "HEAD";
    try {
      if (request.method !== "GET" && !head) {
        request.resume();
        response.setHeader("Allow", "GET, HEAD");
        json(response, 405, { error: "This local server is read-only." });
        return;
      }
      const rawPath = request.url.split("?")[0];
      let decoded;
      try { decoded = decodeURIComponent(rawPath); } catch { json(response, 400, { error: "Invalid path" }, head); return; }
      if (decoded === "/api/health") {
        json(response, 200, { status: "ok", service: "Blicklyxm-local", mode: "local", capabilities: {
          staticHosting: true, liveScoring: true, authentication: false,
          cloudWorkspaces: false, runRecords: false, submissions: false
        } }, head);
        return;
      }
      const parts = decoded.split("/").filter(Boolean);
      if (parts.length === 0) parts.push("index.html");
      const allowed = parts.length === 1 ? PUBLIC_FILES.has(parts[0]) : PUBLIC_DIRS.has(parts[0]);
      if (!allowed || parts.some(part => part.startsWith(".") || /[\\\0:]/.test(part))) {
        json(response, 404, { error: "Not found" }, head); return;
      }
      const candidate = path.resolve(ROOT, ...parts);
      const realPath = await fs.promises.realpath(candidate);
      const allowedRoot = parts.length > 1 ? path.join(ROOT, parts[0]) : ROOT;
      if (!realPath.toLowerCase().startsWith((allowedRoot + path.sep).toLowerCase())) {
        json(response, 404, { error: "Not found" }, head); return;
      }
      const stat = await fs.promises.stat(realPath);
      if (!stat.isFile()) { json(response, 404, { error: "Not found" }, head); return; }
      let start = 0, end = stat.size - 1, status = 200;
      if (request.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
        if (match && (match[1] || match[2])) {
          if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
          else start = Math.max(0, stat.size - Number(match[2]));
        }
        if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
          || start < 0 || start >= stat.size || end < start || (!match[1] && Number(match[2]) < 1)) {
          response.writeHead(416, { "Content-Range": `bytes */${stat.size}`, "Content-Length": 0 });
          response.end(); return;
        }
        status = 206;
        response.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
      }
      response.writeHead(status, {
        "Content-Type": MIME[path.extname(realPath).toLowerCase()] || "application/octet-stream",
        "Content-Length": Math.max(0, end - start + 1),
        "Accept-Ranges": "bytes", "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      if (head || stat.size === 0) { response.end(); return; }
      const stream = fs.createReadStream(realPath, { start, end });
      stream.on("error", () => response.destroy());
      response.on("close", () => stream.destroy());
      stream.pipe(response);
    } catch (error) {
      if (response.headersSent) response.destroy();
      else json(response, ["ENOENT", "ENOTDIR", "EACCES"].includes(error.code) ? 404 : 500, { error: "Resource unavailable" }, head);
    }
  });
}

function startServer({ host = process.env.HOST || "127.0.0.1", port = Number(process.env.PORT || DEFAULT_PORT) } = {}) {
  const server = createServer();
  server.listen(port, host, () => {
    const address = server.address();
    process.stdout.write(`${JSON.stringify({ status: "listening", url: `http://${host}:${address.port}/`, mode: "local", pid: process.pid })}\n`);
  });
  const close = () => { server.close(); server.closeAllConnections(); };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  return server;
}

if (require.main === module) startServer();
module.exports = { createServer, startServer };
