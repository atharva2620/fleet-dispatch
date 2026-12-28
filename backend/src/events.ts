import type pg from "pg";

export type EventEntity = "order" | "assignment" | "driver";

type Queryable = { query: pg.Pool["query"] };

export async function appendEvent(
  db: Queryable,
  kind: string,
  entityType: EventEntity,
  entityId: string,
  payload: Record<string, unknown> = {},
) {
  const result = await db.query<{
    seq: string;
    kind: string;
    entity_type: EventEntity;
    entity_id: string;
    payload: Record<string, unknown>;
    created_at: Date;
  }>(
    `${entityType==="driver"?"":"WITH gate AS MATERIALIZED (SELECT pg_advisory_xact_lock(871201)) "}
     INSERT INTO events (kind, entity_type, entity_id, payload)
     SELECT $1, $2, $3, $4::jsonb ${entityType==="driver"?"":"FROM gate"}
     RETURNING seq, kind, entity_type, entity_id, payload, created_at`,
    [kind, entityType, entityId, JSON.stringify(payload)],
  );
  const row = result.rows[0];
  return {
    seq: Number(row.seq),
    kind: row.kind,
    entityType: row.entity_type,
    entityId: row.entity_id,
    payload: row.payload,
    createdAt: row.created_at,
  };
}

export async function listEvents(pool: pg.Pool, limit = 50) {
  const capped = Math.min(200, Math.max(1, limit));
  const result = await pool.query(
    `SELECT seq, kind, entity_type AS "entityType", entity_id AS "entityId", payload, created_at AS "createdAt"
     FROM events
     ORDER BY seq DESC
     LIMIT $1`,
    [capped],
  );
  return result.rows.map((row) => ({ ...row, seq: Number(row.seq) }));
}

export type EventScope = "desk" | "offers" | "moves" | "pings" | "all";

export function parseEventScope(raw: unknown): EventScope {
  const value = String(raw ?? "desk");
  if (value === "pings" || value === "all" || value === "desk" || value === "offers" || value === "moves") return value;
  return "desk";
}

function eventScopeSql(scope: EventScope) {
  if (scope === "desk") return "entity_type IN ('order', 'assignment')";
  if (scope === "offers") return "entity_type = 'assignment'";
  if (scope === "moves") return "kind IN ('order.created', 'order.updated', 'order.status', 'order.eta')";
  if (scope === "pings") return "kind = 'driver.ping'";
  return "TRUE";
}

export async function listEventsPage(pool: pg.Pool, query: {page:number;pageSize:number;scope:EventScope;q?:string;until?:number}) {
  const pageSize=Math.min(50,Math.max(1,Math.floor(query.pageSize)));
  const until=query.until||await latestEventSeq(pool);
  const args:unknown[]=[until];
  let where=eventScopeSql(query.scope)+" AND seq <= $1";
  if(query.q){
    args.push("%"+query.q+"%");
    where+=` AND (entity_id ILIKE $2 OR kind ILIKE $2 OR seq::text ILIKE $2
      OR payload->>'to' ILIKE $2 OR payload->>'driverId' ILIKE $2 OR payload->>'orderId' ILIKE $2
      OR coalesce(payload->>'orderId',entity_id) IN (SELECT id FROM orders WHERE code ILIKE $2 OR title ILIKE $2 OR pickup_label ILIKE $2 OR dropoff_label ILIKE $2)
      OR coalesce(payload->>'driverId',entity_id) IN (SELECT id FROM drivers WHERE name ILIKE $2))`;
  }
  const count=await pool.query(`SELECT count(*)::int AS total FROM events WHERE ${where}`,args);
  const total=count.rows[0].total;
  const totalPages=Math.max(1,Math.ceil(total/pageSize));
  const page=Math.min(totalPages,Math.max(1,Math.floor(query.page)));
  args.push(pageSize,(page-1)*pageSize);
  const result=await pool.query(`WITH batch AS MATERIALIZED (
    SELECT seq,kind,entity_type AS "entityType",entity_id AS "entityId",payload,created_at AS "createdAt",
      CASE WHEN entity_type='order' THEN entity_id ELSE payload->>'orderId' END AS "orderId",
      CASE WHEN entity_type='driver' THEN entity_id ELSE payload->>'driverId' END AS "driverId"
    FROM events WHERE ${where} ORDER BY seq DESC LIMIT $${args.length-1} OFFSET $${args.length})
    SELECT b.*,o.code,o.title AS "orderTitle",o.pickup_label AS "pickupLabel",o.dropoff_label AS "dropoffLabel",
      o.status AS "orderStatus",d.name AS "driverName"
    FROM batch b LEFT JOIN orders o ON o.id=b."orderId"
    LEFT JOIN drivers d ON d.id=b."driverId" ORDER BY b.seq DESC`,args);
  const summary=await pool.query(`SELECT
      count(*) FILTER (WHERE entity_type IN ('order','assignment'))::int AS desk,
      count(*) FILTER (WHERE entity_type='assignment')::int AS offers,
      count(*) FILTER (WHERE kind IN ('order.created','order.updated','order.status','order.eta'))::int AS moves,
      count(*) FILTER (WHERE kind='driver.ping')::int AS pings,
      count(*)::int AS all
    FROM events WHERE seq <= $1`,[until]);
  return {events:result.rows.map(row=>({...row,seq:Number(row.seq)})),page,pageSize,total,totalPages,scope:query.scope,until,summary:summary.rows[0]};
}

async function insertDeskEvent(
  pool: pg.Pool,
  kind: string,
  entityType: "order" | "assignment",
  entityId: string,
  payload: Record<string, unknown>,
  createdAt: Date,
) {
  await pool.query(
    `INSERT INTO events (kind, entity_type, entity_id, payload, created_at)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [kind, entityType, entityId, JSON.stringify(payload), createdAt.toISOString()],
  );
}

export async function ensureDeskEvents(pool: pg.Pool) {
  const missing = await pool.query<{
    id: string;
    code: string | null;
    status: string;
    driver_id: string | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT o.id, o.code, o.status, o.driver_id, o.created_at, o.updated_at
     FROM orders o
     WHERE NOT EXISTS (
       SELECT 1 FROM events e
       WHERE e.entity_type = 'order' AND e.entity_id = o.id AND e.kind = 'order.created'
     )
     ORDER BY o.created_at, o.id`,
  );

  for (const order of missing.rows) {
    const createdAt = new Date(order.created_at);
    await insertDeskEvent(pool, "order.created", "order", order.id, { status: "created", code: order.code }, createdAt);
    if (!order.driver_id || order.status === "created") continue;

    const assignment = await pool.query<{ id: string }>(
      `SELECT id FROM assignments WHERE order_id = $1 ORDER BY created_at DESC NULLS LAST LIMIT 1`,
      [order.id],
    );
    const assignmentId = assignment.rows[0]?.id ?? `hist-${order.id}`;
    const offeredAt = new Date(createdAt.getTime() + 2 * 60 * 1000);
    await insertDeskEvent(
      pool,
      "assignment.offered",
      "assignment",
      assignmentId,
      { orderId: order.id, driverId: order.driver_id, code: order.code },
      offeredAt,
    );
    await insertDeskEvent(
      pool,
      "order.status",
      "order",
      order.id,
      { from: "created", to: "assigned", driverId: order.driver_id, orderId: order.id },
      new Date(offeredAt.getTime() + 15 * 1000),
    );

    if (order.status === "assigned") continue;

    const acceptedAt = new Date(offeredAt.getTime() + 40 * 1000);
    await insertDeskEvent(
      pool,
      "assignment.accepted",
      "assignment",
      assignmentId,
      { orderId: order.id, driverId: order.driver_id },
      acceptedAt,
    );
    await insertDeskEvent(
      pool,
      "order.status",
      "order",
      order.id,
      { from: "assigned", to: "picked_up", driverId: order.driver_id, orderId: order.id },
      new Date(acceptedAt.getTime() + 8 * 60 * 1000),
    );

    if (order.status !== "delivered") continue;

    const deliveredAt = new Date(order.updated_at);
    await insertDeskEvent(
      pool,
      "assignment.completed",
      "assignment",
      assignmentId,
      { orderId: order.id, driverId: order.driver_id },
      deliveredAt,
    );
    await insertDeskEvent(
      pool,
      "order.status",
      "order",
      order.id,
      { from: "picked_up", to: "delivered", driverId: order.driver_id, orderId: order.id },
      new Date(deliveredAt.getTime() + 5 * 1000),
    );
  }

  const decisions = await pool.query<{
    action: string;
    order_id: string | null;
    driver_id: string | null;
    assignment_id: string | null;
    created_at: Date;
    detail: Record<string, unknown>;
  }>(
    `SELECT action, order_id, driver_id, assignment_id, created_at, detail
     FROM audit_log
     WHERE action IN ('reject', 'expiry')
     ORDER BY created_at, id`,
  );
  for (const row of decisions.rows) {
    if (!row.assignment_id || !row.order_id) continue;
    const kind = row.action === "reject" ? "assignment.rejected" : "assignment.expired";
    const exists = await pool.query(
      `SELECT 1 FROM events WHERE kind = $1 AND entity_type = 'assignment' AND entity_id = $2`,
      [kind, row.assignment_id],
    );
    if (exists.rowCount) continue;
    await insertDeskEvent(
      pool,
      kind,
      "assignment",
      row.assignment_id,
      {
        orderId: row.order_id,
        driverId: row.driver_id,
        reason: row.action === "reject" ? "rejected" : "expired",
        note: row.detail?.note ?? null,
      },
      new Date(row.created_at),
    );
    const returned = await pool.query(
      `SELECT 1 FROM events
       WHERE kind = 'order.status' AND entity_id = $1 AND payload->>'reason' = $2`,
      [row.order_id, row.action === "reject" ? "rejected" : "expired"],
    );
    if (!returned.rowCount) {
      await insertDeskEvent(
        pool,
        "order.status",
        "order",
        row.order_id,
        {
          from: "assigned",
          to: "created",
          driverId: row.driver_id,
          orderId: row.order_id,
          reason: row.action === "reject" ? "rejected" : "expired",
        },
        new Date(new Date(row.created_at).getTime() + 1000),
      );
    }
  }
}

export async function listOrderEventsAfter(pool: pg.Pool, afterSeq: number, limit = 100) {
  const capped = Math.min(200, Math.max(1, limit));
  const result = await pool.query(
    `SELECT seq, kind, entity_type AS "entityType", entity_id AS "entityId", payload, created_at AS "createdAt"
     FROM events
     WHERE seq > $1 AND entity_type IN ('order', 'assignment')
     ORDER BY seq ASC
     LIMIT $2`,
    [afterSeq, capped],
  );
  return result.rows.map((row) => ({ ...row, seq: Number(row.seq) }));
}

export async function latestEventSeq(pool: pg.Pool) {
  const result = await pool.query<{ seq: string | null }>("SELECT max(seq) AS seq FROM events");
  return Number(result.rows[0]?.seq ?? 0);
}
