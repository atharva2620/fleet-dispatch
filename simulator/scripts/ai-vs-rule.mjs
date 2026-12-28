import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runBackendScript } from "./run-backend.mjs";

const scenarioPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scenarios/ai-vs-rule.json");
const scenario = JSON.parse(readFileSync(scenarioPath, "utf8"));

if (scenario.id !== "ai-vs-rule" || scenario.orders < 30 || scenario.drivers !== 50) {
  throw new Error("ai-vs-rule scenario needs id ai-vs-rule, 50 drivers, and at least 30 orders");
}

process.env.SIMULATOR_SEED = String(scenario.seed);
console.log(`Running AI vs rule comparison · seed ${scenario.seed} · ${scenario.orders} orders · ${scenario.drivers} drivers`);
runBackendScript("phase2-scenario.mjs");
