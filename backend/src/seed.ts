import type pg from "pg";
import { hashPassword } from "./auth.js";
import { runDemoBoard } from "./demoBoard.js";
import { ensureDeskEvents } from "./events.js";
import { repairDemoAudit } from "./audit.js";
import { log } from "./log.js";

const SEED_ID = "epic-1-foundation";

const USERS = [
  {
    id: "user-dispatcher",
    username: "dispatcher",
    name: "Dispatcher",
    role: "dispatcher",
    driverId: null,
    password: "Dispatch!2026",
  },
  {
    id: "user-dispatcher-2",
    username: "dispatcher2",
    name: "Second dispatcher",
    role: "dispatcher",
    driverId: null,
    password: "Dispatch!2026",
  },
  {
    id: "user-driver",
    username: "driver",
    name: "Driver",
    role: "driver",
    driverId: null,
    password: "Driver!2026",
  },
] as const;

export async function runSeed(pool: pg.Pool): Promise<void> {
  const existing = await pool.query("SELECT 1 FROM seed_meta WHERE id = $1", [SEED_ID]);
  if (!existing.rowCount) {
    await pool.query("INSERT INTO seed_meta (id, note) VALUES ($1, $2)", [
      SEED_ID,
      "Database seeded for Phase 1 Epic 1. Driver and order seed comes later.",
    ]);
    log.info("seed_recorded", { id: SEED_ID });
  } else {
    log.info("seed_skipped", { id: SEED_ID });
  }

  const usersTable = await pool.query("SELECT to_regclass('public.users') AS name");
  if (!usersTable.rows[0]?.name) return;

  for (const user of USERS) {
    await pool.query(
      `INSERT INTO users (id, username, name, role, driver_id, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (username) DO NOTHING`,
      [user.id, user.username, user.name, user.role, user.driverId, hashPassword(user.password)],
    );
  }
  log.info("auth_users_ready", { count: USERS.length });

  const driversTable = await pool.query("SELECT to_regclass('public.drivers') AS name");
  if (!driversTable.rows[0]?.name) return;

  const seedCount = Math.max(50, Number(process.env.DRIVER_COUNT || 50));
  for (let i = 1; i <= seedCount; i += 1) {
    const id = `drv-${String(i).padStart(3, "0")}`;
    await pool.query("INSERT INTO drivers (id, name,vehicle_plate) VALUES ($1, $2,'MH 12 FD '||(1000+substring($1 from 5)::int)::text) ON CONFLICT (id) DO NOTHING", [
      id,
      `Driver ${String(i).padStart(3, "0")}`,
    ]);
  }
  log.info("drivers_ready", { count: seedCount });

  const zonesTable = await pool.query("SELECT to_regclass('public.zones') AS name");
  if (!zonesTable.rows[0]?.name) return;

  const zones = [
    ["zone-kothrud", "Kothrud", "POLYGON((73.766 18.464, 73.830 18.464, 73.830 18.5599, 73.766 18.5599, 73.766 18.464))"],
    ["zone-shivajinagar", "Shivajinagar", "POLYGON((73.8301 18.5201, 73.8999 18.5201, 73.8999 18.5599, 73.8301 18.5599, 73.8301 18.5201))"],
    ["zone-baner", "Baner", "POLYGON((73.8301 18.5601, 73.8999 18.5601, 73.8999 18.613, 73.8301 18.613, 73.8301 18.5601))"],
    ["zone-hinjewadi", "Hinjewadi", "POLYGON((73.766 18.5601, 73.830 18.5601, 73.830 18.613, 73.766 18.613, 73.766 18.5601))"],
    ["zone-kharadi", "Kharadi", "POLYGON((73.9001 18.5201, 73.979 18.5201, 73.979 18.613, 73.9001 18.613, 73.9001 18.5201))"],
    ["zone-hadapsar", "Hadapsar", "POLYGON((73.8301 18.464, 73.979 18.464, 73.979 18.5199, 73.8301 18.5199, 73.8301 18.464))"],
  ] as const;

  for (const [id, name, wkt] of zones) {
    await pool.query(
      `INSERT INTO zones (id, name, geom)
       VALUES ($1, $2, ST_GeogFromText($3))
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, geom = EXCLUDED.geom`,
      [id, name, `SRID=4326;${wkt}`],
    );
  }
  log.info("zones_ready", { count: zones.length });

  const ordersTable = await pool.query("SELECT to_regclass('public.orders') AS name");
  if (ordersTable.rows[0]?.name) {
    await runDemoBoard(pool);
    await pool.query("UPDATE orders o SET delivery_plate=d.vehicle_plate FROM drivers d WHERE o.driver_id=d.id AND o.status='delivered' AND o.delivery_plate IS NULL");
    await pool.query(`INSERT INTO assignments(id,idempotency_key,order_id,driver_id,status,expires_at)
      SELECT 'seed-'||id,'seed-'||id,id,driver_id,'accepted',now()
      FROM orders WHERE id IN ('ord-pn-2106','ord-pn-2107') AND status IN ('assigned','picked_up')
      AND driver_id IS NOT NULL ON CONFLICT DO NOTHING`);
    await ensureDeskEvents(pool);
    await repairDemoAudit(pool);
  }
}
