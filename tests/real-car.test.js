"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Transport, normalizeAddress } = require("../real-car.js");

test("robot addresses allow HTTP(S) hosts and ports without credentials or paths", () => {
  assert.equal(normalizeAddress("192.168.4.1"), "http://192.168.4.1");
  assert.equal(normalizeAddress("https://robot.local:8443/"), "https://robot.local:8443");
  for (const value of ["", "http://user:pass@robot.local", "http://robot.local/api/control", "http://robot.local/?action=up", "file:///tmp", "javascript:alert(1)"]) {
    assert.throws(() => normalizeAddress(value), value);
  }
});

test("a timed physical action uses the legacy GET protocol and ends with stop", async () => {
  const calls = [], delays = [];
  const transport = new Transport({ address: "192.168.4.1", fetcher: async (url, options) => { calls.push({ url: new URL(url), options }); }, sleep: async ms => delays.push(ms) });
  await transport.motion("up", 1600, 50);
  assert.deepEqual(calls.map(call => call.url.searchParams.get("action")), ["up", "stop"]);
  assert.equal(calls[0].url.pathname, "/api/control");
  assert.equal(calls[0].url.searchParams.get("time"), "1600");
  assert.equal(calls[0].url.searchParams.get("speed"), "50");
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.mode, "no-cors");
  assert.equal(calls[0].options.credentials, "omit");
  assert.deepEqual(delays, [1600]);
});

test("cancelling physical motion still sends an independent stop request", async () => {
  const actions = [], controller = new AbortController();
  const transport = new Transport({ address: "192.168.4.1", fetcher: async url => actions.push(new URL(url).searchParams.get("action")),
    sleep: async () => { controller.abort(); const error = new Error("cancelled"); error.name = "AbortError"; throw error; } });
  await assert.rejects(transport.motion("left", 500, 50, controller.signal), { name: "AbortError" });
  assert.deepEqual(actions, ["left", "stop"]);
  assert.equal(transport.stopFailed, false);
});

test("a failed stop is retained until a later stop succeeds", async () => {
  let fail = true;
  const transport = new Transport({ address: "192.168.4.1", fetcher: async () => { if (fail) throw new Error("offline"); } });
  assert.equal(await transport.stop(), false);
  assert.equal(transport.stopFailed, true);
  fail = false;
  assert.equal(await transport.stop(), true);
  assert.equal(transport.stopFailed, false);
});

test("invalid or excessive physical commands never reach the device", async () => {
  const calls = [];
  const transport = new Transport({ address: "192.168.4.1", fetcher: async url => calls.push(url) });
  await assert.rejects(transport.command("unknown", 100, 50));
  await assert.rejects(transport.command("up", 120001, 50));
  await assert.rejects(transport.command("up", 100, 101));
  assert.deepEqual(calls, []);
});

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
