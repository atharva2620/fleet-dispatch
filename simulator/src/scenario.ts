import { readFile } from "node:fs/promises";
import path from "node:path";

export type Scenario = {
  id: string;
  seed: number;
  drivers: number;
  speed: number;
  tickMs: number;
  dropChance: number;
  badChance: number;
};

export type CliOptions = {
  scenarioPath: string;
  drivers?: number;
  speed?: number;
  ticks?: number;
  dump: boolean;
};

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    scenarioPath: "scenarios/normal-shift.json",
    dump: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--scenario" && next) {
      options.scenarioPath = next;
      i += 1;
    } else if (arg === "--drivers" && next) {
      options.drivers = Number(next);
      i += 1;
    } else if (arg === "--speed" && next) {
      options.speed = Number(next);
      i += 1;
    } else if (arg === "--ticks" && next) {
      options.ticks = Number(next);
      i += 1;
    } else if (arg === "--dump") {
      options.dump = true;
    }
  }
  return options;
}

export async function loadScenario(scenarioPath: string): Promise<Scenario> {
  const file = path.isAbsolute(scenarioPath) ? scenarioPath : path.join(process.cwd(), scenarioPath);
  const parsed = JSON.parse(await readFile(file, "utf8")) as Scenario;
  if (!parsed.id || !parsed.seed || !parsed.drivers) {
    throw new Error("Scenario needs id, seed, and drivers");
  }
  return {
    id: parsed.id,
    seed: parsed.seed,
    drivers: parsed.drivers,
    speed: parsed.speed || 1,
    tickMs: parsed.tickMs || 1000,
    dropChance: parsed.dropChance ?? 0.04,
    badChance: parsed.badChance ?? 0.05,
  };
}
