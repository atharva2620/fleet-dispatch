import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runBackendScript } from "./run-backend.mjs";

const scenarioPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scenarios/scale.json");
const scenario = JSON.parse(readFileSync(scenarioPath, "utf8"));

if (scenario.id !== "scale" || !Array.isArray(scenario.steps) || scenario.steps.length < 2) {
  throw new Error("scale scenario needs id scale and driver-count steps");
}

process.env.SIMULATOR_SEED = String(scenario.seed);
console.log(`Running scale test · seed ${scenario.seed} · steps ${scenario.steps.join(", ")}`);
console.log("Use a disposable Compose stack. This recreates the simulator and removes temporary drivers above 50.");
runBackendScript("phase3-scale.mjs");
