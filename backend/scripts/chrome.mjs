import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
export const cdpPort = Number(process.env.CDP_PORT || 9226);
async function cdpReady() {
  try {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
    return response.ok;
  } catch {
    return false;
  }
}

export async function ensureChrome() {
  if (await cdpReady()) return null;
  const chrome =
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!existsSync(chrome)) throw new Error("Chrome is required for the send-to-marker latency sample.");
  const child = spawn(
    chrome,
    [
      "--headless=new",
      `--remote-debugging-port=${cdpPort}`,
      "--user-data-dir=/tmp/fleet-phase1-chrome",
      "--no-first-run",
      "--disable-gpu",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 40; i += 1) {
    if (await cdpReady()) return child;
    await sleep(250);
  }
  child.kill();
  throw new Error("Chrome DevTools did not start.");
}

