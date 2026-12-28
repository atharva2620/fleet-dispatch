import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const backend = path.join(root, "backend");

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

export function ensureBackend() {
  if (!existsSync(path.join(backend, "node_modules"))) {
    run("npm", ["ci"], backend);
  }
  run("npm", ["run", "build"], backend);
}

export function runBackendScript(script) {
  ensureBackend();
  run("node", [path.join("scripts", script)], backend);
}
