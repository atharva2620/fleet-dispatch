import { interpolate, otherNode, type RoadGraph } from "./graph.js";
import { createRng } from "./rng.js";

export type Ping = {
  driverId: string;
  lat: number;
  lng: number;
  recordedAt: string;
  seq: number;
  quality: "good" | "low";
};

export type DriverState = {
  id: string;
  edgeIndex: number;
  from: number;
  progress: number;
  speedMps: number;
  seq: number;
  lat: number;
  lng: number;
  quality: "good" | "low";
  dropped: boolean;
  road: string;
};

export type FleetSnapshot = {
  tick: number;
  drivers: number;
  moving: number;
  dropped: number;
  lowQuality: number;
  items: DriverState[];
};

export type FleetOptions = {
  dropChance: number;
  badChance: number;
};

function offsetPoint(lat: number, lng: number, meters: number, rng: () => number): [number, number] {
  const bearing = rng() * Math.PI * 2;
  const dLat = (meters * Math.cos(bearing)) / 111_320;
  const dLng = (meters * Math.sin(bearing)) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [lat + dLat, lng + dLng];
}

export function createFleet(graph: RoadGraph, count: number, seed: number, options: FleetOptions) {
  const rng = createRng(seed);
  const drivers: DriverState[] = [];

  for (let i = 0; i < count; i += 1) {
    const edgeIndex = Math.floor(rng() * graph.edges.length);
    const edge = graph.edges[edgeIndex];
    const from = rng() < 0.5 ? edge.a : edge.b;
    const progress = rng() * edge.meters;
    const [lat, lng] = interpolate(graph, edge, from, progress);
    drivers.push({
      id: `drv-${String(i + 1).padStart(3, "0")}`,
      edgeIndex,
      from,
      progress,
      speedMps: 8 + rng() * 6,
      seq: Date.now(),
      lat,
      lng,
      quality: "good",
      dropped: false,
      road: edge.name,
    });
  }

  let tick = 0;
  const driverRng = drivers.map((_, index) => createRng(seed + 1000 + index));

  function chooseNext(driver: DriverState) {
    const edge = graph.edges[driver.edgeIndex];
    const arrived = otherNode(edge, driver.from);
    const options = graph.neighbors[arrived];
    const forward = options.filter((index) => index !== driver.edgeIndex);
    const pool = forward.length ? forward : options;
    const nextIndex = pool[Math.floor(driverRng[Number(driver.id.slice(4)) - 1]() * pool.length)];
    const next = graph.edges[nextIndex];
    driver.edgeIndex = nextIndex;
    driver.from = arrived;
    driver.progress = 0;
    driver.road = next.name;
  }

  function step(dtSec: number): { snapshot: FleetSnapshot; pings: Ping[] } {
    tick += 1;
    const pings: Ping[] = [];
    const recordedAt = new Date().toISOString();

    drivers.forEach((driver, index) => {
      const rng = driverRng[index];
      let remaining = driver.speedMps * dtSec;
      while (remaining > 0) {
        const edge = graph.edges[driver.edgeIndex];
        const left = edge.meters - driver.progress;
        if (remaining < left) {
          driver.progress += remaining;
          remaining = 0;
        } else {
          remaining -= left;
          chooseNext(driver);
        }
      }

      const edge = graph.edges[driver.edgeIndex];
      const [lat, lng] = interpolate(graph, edge, driver.from, driver.progress);
      driver.seq = Math.max(driver.seq + 1, Date.now());
      driver.dropped = rng() < options.dropChance;
      if (driver.dropped) {
        driver.quality = "good";
        return;
      }

      const bad = rng() < options.badChance;
      const point = bad ? offsetPoint(lat, lng, 35 + rng() * 45, rng) : [lat, lng];
      driver.lat = point[0];
      driver.lng = point[1];
      driver.quality = bad ? "low" : "good";
      pings.push({
        driverId: driver.id,
        lat: driver.lat,
        lng: driver.lng,
        recordedAt,
        seq: driver.seq,
        quality: driver.quality,
      });
    });

    return { snapshot: snapshot(), pings };
  }

  function snapshot(): FleetSnapshot {
    return {
      tick,
      drivers: drivers.length,
      moving: drivers.filter((driver) => !driver.dropped).length,
      dropped: drivers.filter((driver) => driver.dropped).length,
      lowQuality: drivers.filter((driver) => driver.quality === "low").length,
      items: drivers.map((driver) => ({ ...driver })),
    };
  }

  return { step, snapshot };
}
