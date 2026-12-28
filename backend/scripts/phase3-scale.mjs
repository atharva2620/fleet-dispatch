import { spawnSync } from "node:child_process";
import WebSocket from "ws";
import { ensureChrome, cdpPort } from "./chrome.mjs";

const steps = [50, 100, 150, 200, 300, 400, 500, 650, 800, 999, 1000];
const docker = process.env.DOCKER || "docker";


function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: new URL("../../", import.meta.url),
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function dockerLogs() {
  const result = spawnSync(docker, ["compose", "logs", "--since", "20s", "simulator", "backend"], {
    cwd: new URL("../../", import.meta.url),
    encoding: "utf8",
  });
  return `${result.stdout || ""}\n${result.stderr || ""}`;
}

async function login() {
  const response = await fetch("http://127.0.0.1:4000/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "dispatcher", password: "Dispatch!2026" }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("dispatcher login failed");
  return cookie;
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.next = 1;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    this.ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
    await new Promise((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error("timeout " + method));
        }
      }, 25000);
    });
  }
}

async function browserMarkerCount(expected) {
  const version = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((response) => response.json());
  const browser = new Cdp(version.webSocketDebuggerUrl);
  await browser.connect();
  const created = await browser.send("Target.createTarget", { url: "about:blank" });
  const attached = await browser.send("Target.attachToTarget", { targetId: created.targetId, flatten: true });
  const sessionId = attached.sessionId;
  await browser.send("Page.enable", {}, sessionId);
  await browser.send("Runtime.enable", {}, sessionId);
  await browser.send("Network.enable", {}, sessionId);

  const evaluate = async (expression) => {
    const result = await browser.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || "evaluate failed");
    return result.result?.value;
  };

  await browser.send("Page.navigate", { url: new URL("/signin",process.env.WEB_URL || "http://127.0.0.1:3000").href }, sessionId);
  const loginStarted = Date.now();
  while (Date.now() - loginStarted < 15000) {
    const ready = await evaluate(`Boolean(document.querySelector("[data-testid='login-form']") || document.querySelector("[data-testid='dispatcher-shell']"))`);
    if (ready) break;
    await sleep(250);
  }
  const needsLogin = await evaluate(`Boolean(document.querySelector("[data-testid='login-form']"))`);
  if (needsLogin) {
    await evaluate(`(() => {
      const set = (el, value) => {
        const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
        proto.set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      set(document.querySelector("[data-testid='login-username']"), "dispatcher");
      set(document.querySelector("[data-testid='login-password']"), "Dispatch!2026");
      document.querySelector("[data-testid='login-submit']").click();
      return true;
    })()`);
  }

  const started = Date.now();
  let markers = 0;
  let shell = false;
  let mapReady = false;
  let chipDrivers = 0;
  while (Date.now() - started < 25000) {
    const snapshot = await evaluate(`(() => {
      const shell = Boolean(document.querySelector("[data-testid='dispatcher-shell']"));
      const map = document.querySelector("[data-testid='live-map']");
      const markers = document.querySelectorAll(".leaflet-marker-icon").length;
      const chip = [...document.querySelectorAll(".desk-stream.online")].map((node) => node.textContent || "").find((text) => /drivers/.test(text)) || "";
      return { shell, map: Boolean(map), markers, chip };
    })()`);
    shell = Boolean(snapshot?.shell);
    mapReady = Boolean(snapshot?.map);
    markers = Number(snapshot?.markers || 0);
    const chipMatch = String(snapshot?.chip || "").match(/(\d+)\s+drivers/);
    chipDrivers = chipMatch ? Number(chipMatch[1]) : 0;
    if (shell && mapReady && markers >= expected) break;
    await sleep(1000);
  }

  await browser.send("Target.closeTarget", { targetId: created.targetId });
  browser.ws.close();
  return { shell, mapReady, markers, chipDrivers, loadMs: Date.now() - started };
}

async function cleanupScaleDrivers() {
  const sql = `
    DELETE FROM driver_live WHERE driver_id ~ '^drv-[0-9]{3}$' AND driver_id > 'drv-050';
    DELETE FROM driver_pings WHERE driver_id ~ '^drv-[0-9]{3}$' AND driver_id > 'drv-050';
    DELETE FROM voice_notes WHERE driver_id ~ '^drv-[0-9]{3}$' AND driver_id > 'drv-050';
    DELETE FROM assignments WHERE driver_id ~ '^drv-[0-9]{3}$' AND driver_id > 'drv-050';
    UPDATE orders SET driver_id = NULL WHERE driver_id ~ '^drv-[0-9]{3}$' AND driver_id > 'drv-050';
    DELETE FROM drivers WHERE id ~ '^drv-[0-9]{3}$' AND id > 'drv-050';
  `;
  run(docker, ["compose", "exec", "-T", "db", "psql", "-U", "fleet", "-d", "fleet", "-c", sql]);
}

async function measure(count) {
  const started = Date.now();
  let live = 0;
  let stale = 0;
  let health = "";
  let liveMs = 0;
  while (Date.now() - started < 30000) {
    const healthResponse = await fetch("http://127.0.0.1:4000/health").catch(() => null);
    health = healthResponse ? await healthResponse.text() : "health unreachable";
    if (!healthResponse?.ok) {
      await sleep(1000);
      continue;
    }
    const cookie = await login();
    const liveStarted = Date.now();
    const liveResponse = await fetch("http://127.0.0.1:4000/dispatcher/live", { headers: { cookie } });
    liveMs = Date.now() - liveStarted;
    if (liveResponse.ok) {
      const body = await liveResponse.json();
      const now = Date.now();
      const current = body.drivers.filter((driver) => {
        const id = String(driver.driverId || "");
        return id >= "drv-001" && id <= `drv-${String(count).padStart(3, "0")}`;
      });
      live = current.length;
      stale = current.filter((driver) => now - Date.parse(driver.updatedAt) > 8000).length;
      if (live >= Math.min(count, 999)) break;
    }
    await sleep(1000);
  }

  await sleep(3000);
  const cookie = await login().catch(() => null);
  if (cookie) {
    const liveResponse = await fetch("http://127.0.0.1:4000/dispatcher/live", { headers: { cookie } });
    if (liveResponse.ok) {
      const body = await liveResponse.json();
      const now = Date.now();
      const current = body.drivers.filter((driver) => {
        const id = String(driver.driverId || "");
        return id >= "drv-001" && id <= `drv-${String(Math.min(count, 999)).padStart(3, "0")}`;
      });
      live = current.length;
      stale = current.filter((driver) => now - Date.parse(driver.updatedAt) > 8000).length;
    }
  }

  const statusResponse = await fetch("http://127.0.0.1:4010/status").catch(() => null);
  const status = statusResponse?.ok ? await statusResponse.json() : null;
  const logs = dockerLogs();
  const publishFailed = /simulator_publish_failed/.test(logs);

  let browser = null;
  try {
    browser = await browserMarkerCount(Math.min(count, 999));
  } catch (error) {
    browser = { error: error instanceof Error ? error.message : String(error), markers: 0, shell: false, mapReady: false };
  }

  const failures = [];
  if (!String(health).includes('"database":"ok"')) failures.push(`health failed: ${health}`);
  if (!status) failures.push("simulator status unavailable");
  else if (status.drivers !== count) failures.push(`simulator drivers ${status.drivers} != ${count}`);
  if (count > 999) failures.push("driver id format drv-000 through drv-999 cannot represent this count");
  else if (live < count) failures.push(`live drivers ${live} < ${count}`);
  if (count <= 999 && stale > 0) failures.push(`${stale} live drivers were stale for more than 8 seconds`);
  if (publishFailed) failures.push("simulator publish failed");
  if (liveMs > 3000) failures.push(`live list took ${liveMs} ms`);
  if (!browser?.shell) failures.push("dispatcher shell did not load");
  else if (!browser.mapReady) failures.push("live map did not load");
  else if (count <= 999 && browser.markers < count) {
    failures.push(`browser markers ${browser.markers} < ${count}`);
  }

  return {
    count,
    live,
    stale,
    simulatorDrivers: status?.drivers ?? null,
    moving: status?.moving ?? null,
    liveMs,
    browser,
    publishFailed,
    failures,
  };
}

run(docker, ["compose", "ps"]);
const existing = run(docker, ["compose", "exec", "-T", "db", "psql", "-U", "fleet", "-d", "fleet", "-Atc",
  "SELECT count(*) FROM drivers WHERE id ~ '^drv-[0-9]{3}$' AND id > 'drv-050'"]);
if (existing.trim() !== "0") throw new Error("Use a fresh 50-driver demo database for scaling.");
const chrome = await ensureChrome();
const results = [];
let firstFailure = null;

try {
  for (const count of steps) {
    try {
      run(docker, ["compose", "up", "-d", "--no-deps", "--force-recreate", "simulator"], {
        DRIVER_COUNT: String(count),
        PATH: process.env.PATH,
      });
    } catch (error) {
      firstFailure = {
        count,
        failures: [error instanceof Error ? error.message : String(error)],
      };
      results.push(firstFailure);
      console.log(JSON.stringify(firstFailure));
      break;
    }
    await sleep(5000);
    const result = await measure(count);
    results.push(result);
    console.log(JSON.stringify(result));
    if (result.failures.length) {
      firstFailure = result;
      break;
    }
  }
} finally {
  chrome?.kill();
  run(docker, ["compose", "up", "-d", "--no-deps", "--force-recreate", "simulator"], {
    DRIVER_COUNT: "50",
    PATH: process.env.PATH,
  });
  await sleep(4000);
  await cleanupScaleDrivers();
}

const passed = results.filter((row) => !row.failures?.length).map((row) => row.count);
const summary = {
  passedCounts: passed,
  lastPassed: passed[passed.length - 1] ?? null,
  firstFailure,
};
console.log(JSON.stringify(summary, null, 2));
await import("node:fs/promises").then((fs) =>
  fs.writeFile("phase3-scale.json", JSON.stringify({ results, summary }, null, 2)),
);
