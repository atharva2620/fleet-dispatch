import type pg from "pg";

export type FactPack = {
  generatedAt: string;
  drivers: {
    id: string;
    name: string;
    lat: number;
    lng: number;
    zoneId: string | null;
    zoneName: string | null;
    quality: string;
    stale: boolean;
    busy: boolean;
    paused: boolean;
    vehicleType?: string;
    plate?: string;
    model?: string;
    updatedAt: string;
  }[];
  orders: {
    id: string;
    code: string;
    title: string;
    merchant: string | null;
    customerName: string | null;
    status: string;
    etaMinutes: number;
    deadline: string;
    updatedAt: string;
    late: boolean;
    driverId: string | null;
    pickupLat: number;
    pickupLng: number;
    dropoffLat: number;
    dropoffLng: number;
    pickupLabel: string | null;
    dropoffLabel: string | null;
    zoneId: string | null;
    zoneName: string | null;
  }[];
  zones: {
    id: string;
    name: string;
    driverCount: number;
    orderCount: number;
    lat: number;
    lng: number;
  }[];
  ids: {
    drivers: string[];
    orders: string[];
    zones: string[];
  };
};

const ID_PATTERN = /\b(?:drv-\d{3}|ord-[0-9a-f-]{36}|zone-[a-z]+)\b/gi;

export async function buildFactPack(pool: pg.Pool): Promise<FactPack> {
  const [drivers, orders, zones] = await Promise.all([
    pool.query(
      `SELECT d.id, d.name,d.paused,d.vehicle_type,d.vehicle_plate,d.vehicle_model,
              l.lat, l.lng, l.quality, l.updated_at AS "updatedAt",
              z.id AS "zoneId", z.name AS "zoneName",
              (
                EXISTS (
                  SELECT 1 FROM assignments a
                  WHERE a.driver_id = d.id AND a.status IN ('offered', 'accepted')
                )
                OR EXISTS (
                  SELECT 1 FROM orders o
                  WHERE o.driver_id = d.id AND o.status IN ('assigned', 'picked_up')
                )
              ) AS busy
       FROM drivers d
       LEFT JOIN driver_live l ON l.driver_id = d.id
       LEFT JOIN zones z ON l.geom IS NOT NULL AND ST_Covers(z.geom, l.geom)
       ORDER BY d.id`,
    ),
    pool.query(
      `SELECT o.id, o.code, o.title, o.merchant, o.customer_name AS "customerName", o.status, o.eta_minutes AS "etaMinutes", o.deadline, o.updated_at AS "updatedAt",
              o.driver_id AS "driverId",
              o.pickup_lat AS "pickupLat", o.pickup_lng AS "pickupLng",
              o.dropoff_lat AS "dropoffLat", o.dropoff_lng AS "dropoffLng",
              o.pickup_label AS "pickupLabel", o.dropoff_label AS "dropoffLabel",
              z.id AS "zoneId", z.name AS "zoneName"
       FROM orders o
       LEFT JOIN zones z ON ST_Covers(z.geom, o.pickup_geom)
       ORDER BY o.created_at DESC`,
    ),
    pool.query(
      `SELECT z.id, z.name,
              ST_Y(ST_Centroid(z.geom::geometry)) AS lat,
              ST_X(ST_Centroid(z.geom::geometry)) AS lng,
              (SELECT count(*)::int FROM driver_live d WHERE ST_Covers(z.geom, d.geom)) AS "driverCount",
              (SELECT count(*)::int FROM orders o WHERE o.status <> 'delivered' AND ST_Covers(z.geom, o.pickup_geom)) AS "orderCount"
       FROM zones z
       ORDER BY z.name`,
    ),
  ]);

  const now = Date.now();
  const pack: FactPack = {
    generatedAt: new Date(now).toISOString(),
    drivers: drivers.rows.map((row) => ({
      id: row.id,
      name: row.name,
      lat: Number(row.lat ?? 0),
      lng: Number(row.lng ?? 0),
      zoneId: row.zoneId ?? null,
      zoneName: row.zoneName ?? null,
      quality: row.quality ?? "unknown",
      stale: !row.updatedAt || now - Date.parse(row.updatedAt) > 5000,
      busy: Boolean(row.busy), paused: Boolean(row.paused),
      vehicleType: row.vehicle_type, plate: row.vehicle_plate, model: row.vehicle_model,
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : "",
    })),
    orders: orders.rows.map((row) => {
      const deadline = new Date(row.deadline).toISOString();
      return {
        id: row.id,
        code: row.code ? String(row.code) : String(row.id).slice(0, 12),
        title: row.title ? String(row.title) : "Pune delivery",
        merchant: row.merchant ? String(row.merchant) : null,
        customerName: row.customerName ? String(row.customerName) : null,
        status: row.status,
        etaMinutes: Number(row.etaMinutes),
        deadline,
        updatedAt: new Date(row.updatedAt).toISOString(),
        late: now > Date.parse(deadline) && row.status !== "delivered",
        driverId: row.driverId ?? null,
        pickupLat: Number(row.pickupLat),
        pickupLng: Number(row.pickupLng),
        dropoffLat: Number(row.dropoffLat),
        dropoffLng: Number(row.dropoffLng),
        pickupLabel: row.pickupLabel ?? null,
        dropoffLabel: row.dropoffLabel ?? null,
        zoneId: row.zoneId ?? null,
        zoneName: row.zoneName ?? null,
      };
    }),
    zones: zones.rows.map((row) => ({
      id: row.id,
      name: row.name,
      driverCount: row.driverCount,
      orderCount: row.orderCount,
      lat: Number(row.lat),
      lng: Number(row.lng),
    })),
    ids: { drivers: [], orders: [], zones: [] },
  };
  pack.ids = {
    drivers: pack.drivers.map((driver) => driver.id),
    orders: pack.orders.map((order) => order.id),
    zones: pack.zones.map((zone) => zone.id),
  };
  return pack;
}

export function citedIds(text: string): string[] {
  return [...new Set((text.match(ID_PATTERN) ?? []).map((id) => id.toLowerCase()))];
}

export function unknownIds(pack: FactPack, text: string): string[] {
  const allowed = new Set([...pack.ids.drivers, ...pack.ids.orders, ...pack.ids.zones].map((id) => id.toLowerCase()));
  return citedIds(text).filter((id) => !allowed.has(id));
}

export function assertCitedIds(pack: FactPack, text: string) {
  const invented = unknownIds(pack, text);
  if (invented.length) {
    const error = new Error(`Answer cited ids that are not in the live fact pack: ${invented.join(", ")}`);
    (error as Error & { status?: number }).status = 409;
    throw error;
  }
}
