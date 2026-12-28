import type pg from "pg";

export type AuditAction = "assign" | "accept" | "reject" | "expiry" | "assign_conflict";

type Queryable = { query: pg.Pool["query"] };

export async function writeAudit(
  db: Queryable,
  entry: {
    action: AuditAction;
    actor: string;
    orderId?: string | null;
    driverId?: string | null;
    assignmentId?: string | null;
    result: string;
    detail?: Record<string, unknown>;
  },
) {
  const result = await db.query(
    `INSERT INTO audit_log (action, actor, order_id, driver_id, assignment_id, result, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
     RETURNING id, action, actor, order_id AS "orderId", driver_id AS "driverId",
               assignment_id AS "assignmentId", result, detail, created_at AS "createdAt"`,
    [
      entry.action,
      entry.actor,
      entry.orderId ?? null,
      entry.driverId ?? null,
      entry.assignmentId ?? null,
      entry.result,
      JSON.stringify(entry.detail ?? {}),
    ],
  );
  return result.rows[0];
}

export async function listAudit(pool: pg.Pool, limit = 50) {
  const capped = Math.min(200, Math.max(1, limit));
  const result = await pool.query(
    `SELECT id, action, actor, order_id AS "orderId", driver_id AS "driverId",
            assignment_id AS "assignmentId", result, detail, created_at AS "createdAt"
     FROM audit_log
     ORDER BY id DESC
     LIMIT $1`,
    [capped],
  );
  return result.rows;
}

const actorKindSql = `CASE
      WHEN a.actor = 'system' THEN 'system'
      WHEN a.actor LIKE 'drv-%' THEN 'driver'
      ELSE 'dispatcher'
    END`;

const auditSelect = `a.id,a.action,a.actor,a.order_id AS "orderId",a.driver_id AS "driverId",
    d.name AS "driverName",o.code,o.title AS "orderTitle",o.status AS "orderStatus",
    o.pickup_label AS "pickupLabel",o.dropoff_label AS "dropoffLabel",
    a.assignment_id AS "assignmentId",a.result,a.detail,a.created_at AS "createdAt",
    ${actorKindSql} AS "actorKind",
    COALESCE(u.name, ad.name, CASE WHEN a.actor = 'system' THEN 'System' ELSE a.actor END) AS "actorName"`;

const auditFrom = `FROM audit_log a
    LEFT JOIN drivers d ON d.id = a.driver_id
    LEFT JOIN orders o ON o.id = a.order_id
    LEFT JOIN LATERAL (
      SELECT name FROM users
      WHERE username = a.actor
         OR lower(replace(name, ' ', '.')) = lower(a.actor)
         OR lower(name) = lower(replace(a.actor, '.', ' '))
      LIMIT 1
    ) u ON true
    LEFT JOIN drivers ad ON ad.id = a.actor`;

const searchSql = `($2 = '' OR concat_ws(' ', a.actor, a.id, a.driver_id, a.order_id, a.assignment_id, a.result,
    d.name, o.code, o.title, o.pickup_label, o.dropoff_label, u.name, ad.name,
    a.detail->>'reason', a.detail->>'note') ILIKE '%' || $2 || '%')`;

const whoSql = `($3 = 'all'
    OR ($3 = 'system' AND a.actor = 'system')
    OR ($3 = 'driver' AND a.actor LIKE 'drv-%')
    OR ($3 = 'dispatcher' AND a.actor <> 'system' AND a.actor NOT LIKE 'drv-%'))`;

export async function listAuditPage(
  pool: pg.Pool,
  query: { page: number; pageSize: number; action: string; q: string; who?: string; until?: number },
) {
  const pageSize = Math.min(50, Math.max(1, Math.floor(query.pageSize)));
  const until = query.until || Number((await pool.query("SELECT coalesce(max(id),0) AS latest FROM audit_log")).rows[0].latest);
  const who = query.who === "dispatcher" || query.who === "driver" || query.who === "system" ? query.who : "all";
  const from = `${auditFrom}
    WHERE a.id <= $1 AND ${searchSql} AND ${whoSql}`;
  const params = [until, query.q, who];
  const counts = await pool.query(`SELECT a.action, count(*)::int AS n ${from} GROUP BY a.action`, params);
  const summary: Record<string, number> = { all: 0, assign: 0, accept: 0, reject: 0, expiry: 0, assign_conflict: 0 };
  for (const row of counts.rows) {
    summary[row.action] = row.n;
    summary.all += row.n;
  }
  const whoCounts = await pool.query(
    `SELECT ${actorKindSql} AS kind, count(*)::int AS n ${auditFrom}
     WHERE a.id <= $1 AND ${searchSql}
     GROUP BY 1`,
    [until, query.q],
  );
  const actors: Record<string, number> = { all: 0, dispatcher: 0, driver: 0, system: 0 };
  for (const row of whoCounts.rows) {
    actors[row.kind] = row.n;
    actors.all += row.n;
  }
  const action = query.action === "all" || Object.hasOwn(summary, query.action) ? query.action : "all";
  const total = action === "all" ? summary.all : summary[action] || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(query.page)));
  const result = await pool.query(
    `SELECT ${auditSelect}
    ${from} AND ($4 = 'all' OR a.action = $4)
    ORDER BY a.id DESC LIMIT $5 OFFSET $6`,
    [...params, action, pageSize, (page - 1) * pageSize],
  );
  const orderIds = [...new Set(result.rows.map((row: { orderId?: string | null }) => row.orderId).filter(Boolean))];
  const trails: Record<string, unknown[]> = {};
  if (orderIds.length) {
    const related = await pool.query(
      `SELECT ${auditSelect} ${auditFrom}
      WHERE a.order_id = ANY($1::text[]) ORDER BY a.id ASC`,
      [orderIds],
    );
    for (const row of related.rows) {
      const key = String(row.orderId);
      trails[key] = trails[key] || [];
      trails[key].push(row);
    }
  }
  return { audit: result.rows, page, pageSize, total, totalPages, until, summary, actors, trails };
}

export async function repairDemoAudit(pool: pg.Pool) {
  const done = await pool.query("SELECT 1 FROM seed_meta WHERE id = $1", ["pune-desk-audit-v2"]);
  if (done.rowCount) return;
  await pool.query(
    `UPDATE audit_log a
     SET detail = CASE
           WHEN a.action = 'reject' THEN a.detail
           ELSE jsonb_build_object(
             'note',
             CASE a.action
               WHEN 'assign' THEN 'Offer sent to ' || coalesce(d.name, a.driver_id)
               WHEN 'accept' THEN coalesce(d.name, a.driver_id) || ' accepted the offer'
               WHEN 'expiry' THEN 'No response from ' || coalesce(d.name, a.driver_id) || ' within 30 seconds'
               ELSE coalesce(a.detail->>'note', a.result)
             END
           )
         END,
         created_at = CASE
           WHEN a.assignment_id = 'asg-demo-2106' AND a.action = 'assign' THEN now() - interval '22 minutes'
           WHEN a.assignment_id = 'asg-demo-2106' AND a.action = 'accept' THEN now() - interval '21 minutes 40 seconds'
           WHEN a.assignment_id = 'asg-demo-2107' AND a.action = 'assign' THEN now() - interval '16 minutes'
           WHEN a.assignment_id = 'asg-demo-2107' AND a.action = 'accept' THEN now() - interval '15 minutes 35 seconds'
           WHEN a.assignment_id = 'asg-demo-2105' AND a.action = 'reject' THEN now() - interval '9 minutes'
           WHEN a.assignment_id = 'asg-demo-2103' AND a.action = 'expiry' THEN now() - interval '4 minutes'
           ELSE a.created_at
         END
     FROM drivers d
     WHERE d.id = a.driver_id
       AND a.assignment_id LIKE 'asg-demo-%'`,
  );
  await pool.query("INSERT INTO seed_meta (id, note) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
    "pune-desk-audit-v2",
    "Corrected demo audit notes and staggered decision times.",
  ]);
}
