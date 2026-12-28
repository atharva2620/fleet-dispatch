import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";


const require = createRequire(import.meta.url);
const { WebSocket } = require("ws");

const base = process.env.BACKEND_URL || "http://127.0.0.1:4000";
const web = process.env.WEB_URL || "http://127.0.0.1:3000";
import { ensureChrome, cdpPort } from "./chrome.mjs";

async function login(username, password) {
  const response = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!response.ok || !cookie) throw new Error(`login failed for ${username}`);
  return cookie;
}

async function json(path, cookie, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers || {}) },
  });
  const body = await response.json();
  return { status: response.status, body };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cdpRequest(method, urlPath) {
  return fetch(`http://127.0.0.1:${cdpPort}${urlPath}`, { method }).then((response) => response.json());
}

async function measureSendToMarker() {
  const created = await cdpRequest("PUT", `/json/new?${encodeURIComponent("about:blank")}`);
  const socket = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  let nextId = 1;
  const pending = new Map();
  socket.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  const send = (method, params = {}) => {
    const id = nextId++;
    socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => pending.set(id, resolve));
  };
  const evalJson = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.result?.exceptionDetails) throw new Error(JSON.stringify(result.result.exceptionDetails));
    return result.result.result.value;
  };
  const waitFor = async (expression, timeoutMs = 20000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        if (await evalJson(expression)) return;
      } catch {
        // The page may still be loading.
      }
      await sleep(80);
    }
    throw new Error(`Timed out waiting for ${expression}`);
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.clearBrowserCookies");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${web}/signin` });
  await waitFor(`!!document.querySelector('[data-testid="login-form"]')`);
  await evalJson(`(() => {
    const set = (el, value) => {
      const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
      proto.set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    set(document.querySelector('[data-testid="login-username"]'), "dispatcher");
    set(document.querySelector('[data-testid="login-password"]'), "Dispatch!2026");
    document.querySelector('[data-testid="login-submit"]').click();
    return true;
  })()`);
  await waitFor(`document.querySelectorAll('.leaflet-marker-icon').length >= 40 && !!document.querySelector('.desk-stream.online')`);

  const samples = [];
  for (let i = 0; i < 20; i += 1) {
    const body = {
      driverId: "drv-001",
      lat: 18.523 + i * 0.0005,
      lng: 73.853 + i * 0.0005,
      recordedAt: new Date().toISOString(),
      seq: Date.now() + i,
      quality: "good",
    };
    const sendAt = Date.now();
    const posted = await fetch(`${base}/simulator/pings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.SIMULATOR_KEY || "local-simulator-key"}`,
      },
      body: JSON.stringify(body),
    });
    assert(posted.ok && (await posted.json()).results[0].acceptedLive, "latency ping was rejected");
    const start = Date.now();
    let seen = false;
    while (Date.now() - start < 2500) {
      const after = await evalJson(`(() => {
        const marker = [...document.querySelectorAll('.leaflet-marker-icon')].find((el) => (el.title || "") === "drv-001");
        return marker?.getAttribute("data-painted-seq");
      })()`);
      if (after === String(body.seq)) {
        seen = true;
        break;
      }
      await sleep(8);
    }
    assert(seen, `marker did not move for sample ${i}`);
    samples.push(Date.now() - sendAt);
  }
  socket.close();
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    method: "send-to-marker",
    samples: samples.length,
    latencyMedianMs: sorted[Math.floor(sorted.length / 2)],
    latencyMaxMs: sorted[sorted.length - 1],
  };
}

async function main() {
  const health = await fetch(`${base}/health`);
  assert(health.ok, "health failed");

  const anon = await fetch(`${base}/dispatcher/orders`);
  assert(anon.status === 401, "signed-out call should be 401");

  const dispatcher = await login("dispatcher", "Dispatch!2026");
  const driver = await login("driver", "Driver!2026");
  const wrongRole = await json("/driver/offer", dispatcher);
  assert(wrongRole.status === 403, "dispatcher on driver route should be 403");
  const driverOrders = await json("/dispatcher/orders", driver);
  assert(driverOrders.status === 403, "driver on dispatcher route should be 403");

  const badOrder = await json("/dispatcher/orders", dispatcher, { method: "POST", body: JSON.stringify({}) });
  assert(badOrder.status === 400, "invalid order should be 400");

  const deadline = new Date(Date.now() + 3600000).toISOString();
  const key = `reg-${Date.now()}`;
  const created = await json("/dispatcher/orders", dispatcher, {
    method: "POST",
    body: JSON.stringify({
      idempotencyKey: key,
      pickupLat: 18.52,
      pickupLng: 73.85,
      dropoffLat: 18.53,
      dropoffLng: 73.84,
      deadline,
    }),
  });
  assert(created.status === 201, "order create failed");
  const replay = await json("/dispatcher/orders", dispatcher, {
    method: "POST",
    body: JSON.stringify({
      idempotencyKey: key,
      pickupLat: 18.52,
      pickupLng: 73.85,
      dropoffLat: 18.53,
      dropoffLng: 73.84,
      deadline,
    }),
  });
  assert(replay.body.order.id === created.body.order.id, "idempotent create failed");

  const jump = await json(`/dispatcher/orders/${created.body.order.id}/status`, dispatcher, {
    method: "POST",
    body: JSON.stringify({ status: "delivered" }),
  });
  assert(jump.status === 409, "illegal jump should be 409");

  const events = await json("/dispatcher/events?limit=20", dispatcher);
  assert(events.status === 200 && events.body.events.length > 0, "events missing");
  assert(events.body.events.every((event) => Number.isInteger(event.seq)), "event sequence missing");

  const race = spawnSync("node", ["scripts/assign-race.mjs"], { stdio: "inherit" });
  assert(race.status === 0, "assign race failed");

  const audit = await json("/dispatcher/audit?limit=30", dispatcher);
  assert(audit.status === 200, "audit missing");
  assert(audit.body.audit.some((row) => row.action === "assign"), "assign audit missing");
  assert(audit.body.audit.some((row) => row.action === "assign_conflict"), "conflict audit missing");

  if(process.argv.includes("--api-only")){
    console.log("API-only checks passed. See Dashboard > Diagnostics for browser latency.");
    return;
  }
  const chrome = await ensureChrome();
  try {
    const latency = await measureSendToMarker();
    console.log(JSON.stringify({ ok: true, ...latency }));
    assert(latency.latencyMaxMs <= 2000, "latency exceeded 2 seconds");
  } finally {
    if (chrome) chrome.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
