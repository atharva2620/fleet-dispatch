import { predictRoadKm } from "./roadModel.js";
import type pg from "pg";
import { buildFactPack, type FactPack } from "./facts.js";

export type DriverSuggestion = {
  driverId: string;
  rank: number;
  name: string;
  roadKm: number;
  pickupEtaMin: number;
  slackMin: number|null;
  sameZone: boolean;
  zone: string|null;
  stale: boolean;
  quality: string;
  distanceKm: number;
  score: number;
  reasons: string[];
};

export type SuggestionResult = {
  orderId: string;
  eligibleCount: number;
  nearest: { driverId: string; distanceKm: number; reason: string } | null;
  suggestions: DriverSuggestion[];
  confirmed: false;
};

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const toRad = (n: number) => (n * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function dispatchScore(distanceKm: number, sameZone: boolean, driver: {stale: boolean; quality: string}, slackMin: number | null) {
    let score = 1000 - distanceKm * 20;
    if (sameZone) score += 25;
    if (driver.stale) score -= 40;
    if (driver.quality !== "good") score -= 15;
    if (slackMin !== null) score += Math.max(-40, Math.min(20, slackMin));
    return score;
}

export function eligible(driver: FactPack["drivers"][number]) {
  return Boolean(driver.updatedAt) && !driver.paused && !driver.busy && Number.isFinite(driver.lat) && Number.isFinite(driver.lng);
}

export async function suggestDrivers(pool: pg.Pool, orderId: string): Promise<SuggestionResult> {
  const pack = await buildFactPack(pool);
  const order = pack.orders.find((row) => row.id === orderId);
  if (!order) {
    const error = new Error("Order not found.");
    (error as Error & { status?: number }).status = 404;
    throw error;
  }
  if (order.status !== "created") {
    const error = new Error("Suggestions are only available for a created order.");
    (error as Error & { status?: number }).status = 409;
    throw error;
  }

  const distances = await pool.query<{ id: string; meters: string }>(
    `SELECT d.id, ST_Distance(l.geom::geography, o.pickup_geom::geography) AS meters
     FROM drivers d
     JOIN driver_live l ON l.driver_id = d.id
     JOIN orders o ON o.id = $1
     WHERE l.geom IS NOT NULL`,
    [orderId],
  );
  const meters = new Map(distances.rows.map((row) => [row.id, Number(row.meters)]));

  const now = Date.now();
  const deadline = Date.parse(order.deadline);
  const candidates = pack.drivers.filter(eligible).map((driver) => {
    const distanceKm = meters.has(driver.id)
      ? Number(meters.get(driver.id)) / 1000
      : haversineKm(driver.lat, driver.lng, order.pickupLat, order.pickupLng);
    const roadKm = predictRoadKm(driver.lat, driver.lng, order.pickupLat, order.pickupLng);
    const pickupEtaMin = Math.max(1, Math.round((roadKm / 22) * 60));
    const slackMin = Number.isNaN(deadline) ? null : (deadline - now) / 60_000 - pickupEtaMin - order.etaMinutes;
    const sameZone = Boolean(order.zoneId && driver.zoneId === order.zoneId);
    const score = dispatchScore(roadKm, sameZone, driver, slackMin);
    const reasons = [
      `${distanceKm.toFixed(2)} km straight line to ${order.id}, estimated ${roadKm.toFixed(2)} km by road`,
      sameZone ? `already in ${order.zoneId}` : `outside ${order.zoneId ?? "the pickup zone"}`,
      driver.stale ? "live position is stale" : "live position is fresh",
      `signal quality ${driver.quality}`,
      slackMin === null
        ? "deadline is missing"
        : slackMin >= 0
          ? `can still meet deadline ${order.deadline}`
          : `may miss deadline ${order.deadline}`,
    ];
    return { driverId: driver.id, name:driver.name, distanceKm, score, reasons,
      roadKm:Number(roadKm.toFixed(2)), pickupEtaMin, slackMin:slackMin===null?null:Math.floor(slackMin),
      sameZone, zone:driver.zoneName, stale:driver.stale, quality:driver.quality };
  });

  candidates.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm || a.driverId.localeCompare(b.driverId));
  const nearest = [...candidates].sort((a, b) => a.distanceKm - b.distanceKm || a.driverId.localeCompare(b.driverId))[0];

  return {
    orderId,
    eligibleCount: candidates.length,
    nearest: nearest
      ? {
          driverId: nearest.driverId,
          distanceKm: Number(nearest.distanceKm.toFixed(3)),
          reason: `Nearest eligible driver to ${order.id} is ${nearest.driverId} at ${nearest.distanceKm.toFixed(2)} km.`,
        }
      : null,
    suggestions: candidates.slice(0, 3).map((row, index) => ({
      ...row,
      rank: index + 1,
      distanceKm: Number(row.distanceKm.toFixed(3)),
      score: Number(row.score.toFixed(2)),
      reasons: row.reasons,
    })),
    confirmed: false,
  };
}
