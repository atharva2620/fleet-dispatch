import type pg from "pg";
import { appendEvent } from "./events.js";

export type PingInput = {
  driverId: string;
  lat: number;
  lng: number;
  recordedAt: string;
  seq: number;
  quality: "good" | "low";
};

export type LivePing = PingInput & {
  serverTime: string;
  acceptedLive: boolean;
};

export function parsePing(raw: unknown): PingInput {
  if (!raw || typeof raw !== "object") throw new Error("Ping body is required.");
  const body = raw as Record<string, unknown>;
  const driverId = String(body.driverId ?? "");
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const recordedAt = String(body.recordedAt ?? "");
  const seq = Number(body.seq);
  const quality = String(body.quality ?? "");

  if (!/^drv-\d{3}$/.test(driverId)) throw new Error("driverId must look like drv-001.");
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error("lat is out of range.");
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw new Error("lng is out of range.");
  if (!Number.isInteger(seq) || seq < 1 || seq > Number.MAX_SAFE_INTEGER) {
    throw new Error("seq must be a positive integer.");
  }
  if (quality !== "good" && quality !== "low") throw new Error("quality must be good or low.");
  if (Number.isNaN(Date.parse(recordedAt))) throw new Error("recordedAt must be a timestamp.");

  return { driverId, lat, lng, recordedAt, seq, quality };
}

export async function ingestPing(pool: pg.Pool, ping: PingInput): Promise<LivePing> {
  await pool.query("INSERT INTO drivers (id,name,vehicle_plate) VALUES ($1,$2,CASE WHEN $1 ~ '^drv-[0-9]+$' THEN 'MH 12 FD '||(1000+substring($1 from 5)::int)::text END) ON CONFLICT (id) DO NOTHING", [
    ping.driverId,
    `Driver ${ping.driverId.slice(4)}`,
  ]);

  await pool.query(
    `INSERT INTO driver_pings (driver_id, lat, lng, geom, recorded_at, seq, quality)
     VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4, $5, $6)
     ON CONFLICT (driver_id, seq) DO NOTHING`,
    [ping.driverId, ping.lat, ping.lng, ping.recordedAt, ping.seq, ping.quality],
  );

  const result = await pool.query(
      `INSERT INTO driver_live (driver_id, lat, lng, geom, recorded_at, seq, quality, updated_at)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4, $5, $6, now())
       ON CONFLICT (driver_id) DO UPDATE SET
         lat = EXCLUDED.lat,
         lng = EXCLUDED.lng,
         geom = EXCLUDED.geom,
         recorded_at = EXCLUDED.recorded_at,
         seq = EXCLUDED.seq,
         quality = EXCLUDED.quality,
         updated_at = now()
       WHERE driver_live.seq < EXCLUDED.seq`,
      [ping.driverId, ping.lat, ping.lng, ping.recordedAt, ping.seq, ping.quality],
  );
  const acceptedLive = result.rowCount === 1;

  const stored = { ...ping, serverTime: new Date().toISOString(), acceptedLive };
  await appendEvent(pool, "driver.ping", "driver", ping.driverId, {
    lat: ping.lat,
    lng: ping.lng,
    seq: ping.seq,
    quality: ping.quality,
    recordedAt: ping.recordedAt,
    acceptedLive,
  });
  return stored;
}
