import http from "node:http";
import { createFleet } from "./fleet.js";
import { loadGraph } from "./graph.js";
import { log } from "./log.js";
import { loadScenario, parseArgs } from "./scenario.js";

const port = Number(process.env.PORT || 4010);

async function start() {
  const cli = parseArgs(process.argv.slice(2));
  const scenario = await loadScenario(cli.scenarioPath);
  const driverCount = cli.drivers ?? Number(process.env.DRIVER_COUNT || scenario.drivers);
  const speed = cli.speed ?? Number(process.env.SIMULATOR_SPEED || scenario.speed);
  const seed = Number(process.env.SIMULATOR_SEED || scenario.seed);

  if (!Number.isInteger(driverCount) || driverCount < 1) {
    throw new Error("DRIVER_COUNT must be a positive integer");
  }
  if (!(speed > 0)) {
    throw new Error("speed must be greater than 0");
  }

  const graph = await loadGraph();
  const fleet = createFleet(graph, driverCount, seed, {
    dropChance: scenario.dropChance,
    badChance: scenario.badChance,
  });

  if(!cli.dump)log.info("simulator_ready", {
    scenario: scenario.id,
    drivers: driverCount,
    seed,
    speed,
    nodes: graph.nodes.length,
    edges: graph.edges.length,
  });

  const intervalMs = Math.max(20, Math.round(scenario.tickMs / speed));
  const dumps: unknown[] = [];

  const backendUrl = process.env.BACKEND_URL;
  const simulatorKey = process.env.SIMULATOR_KEY || "local-simulator-key";

  const publish = async (pings: { driverId: string; lat: number; lng: number; recordedAt: string; seq: number; quality: string }[]) => {
    if (!backendUrl || cli.ticks) return;
    try {
      const response = await fetch(`${backendUrl}/simulator/pings`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${simulatorKey}`,
        },
        body: JSON.stringify({ pings }),
      });
      if (!response.ok) {
        log.error("simulator_publish_failed", { status: response.status });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "publish failed";
      log.error("simulator_publish_failed", { reason: message });
    }
  };

  const runTick = () => {
    const { snapshot, pings } = fleet.step(1);
    void publish(pings);
    if (cli.dump) {
      dumps.push({
        tick: snapshot.tick,
        items: snapshot.items.map((driver) => ({
          id: driver.id,
          lat: Number(driver.lat.toFixed(6)),
          lng: Number(driver.lng.toFixed(6)),
          seq: snapshot.tick,
          quality: driver.quality,
          dropped: driver.dropped,
        })),
        pings: pings.map((ping) => ({ ...ping, seq:snapshot.tick, recordedAt: undefined })),
      });
    }
    if (!cli.dump) {
      log.info("simulator_tick", {
        tick: snapshot.tick,
        pings: pings.length,
        dropped: snapshot.dropped,
        lowQuality: snapshot.lowQuality,
        speed,
      });
    }
    return snapshot;
  };

  if (cli.ticks) {
    for (let i = 0; i < cli.ticks; i += 1) runTick();
    if (cli.dump) process.stdout.write(`${JSON.stringify(dumps)}\n`);
    return;
  }

  setInterval(runTick, intervalMs);

  const server = http.createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "ok", scenario: scenario.id, speed }));
      return;
    }
    if (request.url === "/status") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ...fleet.snapshot(), scenario: scenario.id, speed }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "Not found" }));
  });

  server.listen(port, "0.0.0.0", () => {
    log.info("simulator_listening", { port, intervalMs });
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown simulator error";
  log.error("simulator_failed", { reason: message });
  process.exit(1);
});
