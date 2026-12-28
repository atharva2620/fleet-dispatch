import { randomUUID } from "node:crypto";
import type pg from "pg";
import { writeAudit } from "./audit.js";
import { appendEvent } from "./events.js";

const OFFER_MS = 30_000;

function fail(message: string, status: number) {
  const error = new Error(message) as Error & { status: number };
  error.status = status;
  return error;
}

type Queryable = { query: pg.Pool["query"] };

export async function expireOffers(pool: Queryable) {
  const expired = await pool.query<{ id: string; order_id: string; driver_id: string }>(
    `UPDATE assignments
     SET status = 'expired', updated_at = now()
     WHERE status = 'offered' AND expires_at <= now()
     RETURNING id, order_id, driver_id`,
  );
  for (const row of expired.rows) {
    await pool.query(
      `UPDATE orders SET status = 'created', driver_id = NULL, updated_at = now()
       WHERE id = $1 AND status = 'assigned'`,
      [row.order_id],
    );
    await appendEvent(pool, "assignment.expired", "assignment", row.id, {
      orderId: row.order_id,
      driverId: row.driver_id,
    });
    await appendEvent(pool, "order.status", "order", row.order_id, { from: "assigned", to: "created", reason: "expired" });
    await writeAudit(pool, {
      action: "expiry",
      actor: "system",
      orderId: row.order_id,
      driverId: row.driver_id,
      assignmentId: row.id,
      result: "expired",
    });
  }
  return expired.rowCount ?? 0;
}

export async function assignOrder(
  pool: pg.Pool,
  orderId: string,
  driverId: string,
  idempotencyKey: string,
  actor = "dispatcher",
  version?:string,
) {
  if (!idempotencyKey) throw fail("idempotencyKey is required.", 400);
  if (!/^drv-\d{3}$/.test(driverId)) throw fail("driverId must look like drv-001.", 400);

  const replay = await pool.query("SELECT * FROM assignments WHERE idempotency_key = $1", [idempotencyKey]);
  if (replay.rowCount) return { assignment: replay.rows[0], replayed: true };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await expireOffers(client);

    const order = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!order.rowCount) throw fail("Order not found.", 404);
    if(version && new Date(order.rows[0].updated_at).toISOString()!==version)
      throw fail("Order changed. Review the updated details before sending another offer.",409);
    if (order.rows[0].status !== "created") throw fail("Order is not open for assignment.", 409);

    const driver = await client.query("SELECT paused FROM drivers WHERE id = $1 FOR UPDATE", [driverId]);
    if (!driver.rowCount) throw fail("Unknown driver.", 404);

    if(driver.rows[0].paused)throw fail("This driver has paused offers.",409);
    // Seeded active orders may predate the assignment ledger.
    const busy = await client.query(
      "SELECT 1 FROM orders WHERE driver_id = $1 AND status IN ('assigned','picked_up') LIMIT 1",
      [driverId],
    );
    if (busy.rowCount) throw fail("Driver already has an active order.", 409);

    const assignmentId = `asg-${randomUUID()}`;
    try {
      const inserted = await client.query(
        `INSERT INTO assignments (id, idempotency_key, order_id, driver_id, status, expires_at)
         VALUES ($1, $2, $3, $4, 'offered', now() + ($5 || ' milliseconds')::interval)
         RETURNING *`,
        [assignmentId, idempotencyKey, orderId, driverId, String(OFFER_MS)],
      );
      await client.query(
        `UPDATE orders SET status = 'assigned', driver_id = $2, updated_at = now() WHERE id = $1`,
        [orderId, driverId],
      );
      await appendEvent(client, "assignment.offered", "assignment", assignmentId, {
        orderId,
        driverId,
        idempotencyKey,
      });
      await appendEvent(client, "order.status", "order", orderId, { from: "created", to: "assigned", driverId });
      await writeAudit(client, {
        action: "assign",
        actor,
        orderId,
        driverId,
        assignmentId,
        result: "offered",
        detail: { idempotencyKey },
      });
      await client.query("COMMIT");
      return { assignment: inserted.rows[0], replayed: false };
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
      await client.query("ROLLBACK");
      // Use the checked-out client. A pool query here deadlocks when every
      // connection is already held by concurrent assign attempts.
      const replayAfter = await client.query("SELECT * FROM assignments WHERE idempotency_key = $1", [idempotencyKey]);
      if (replayAfter.rowCount) return { assignment: replayAfter.rows[0], replayed: true };
      throw fail("Driver or order already has an active assignment.", 409);
    }
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The transaction may already be closed.
    }
    const status = (error as Error & { status?: number }).status;
    if (status === 409) {
      // Stay on the checked-out client so a burst of conflicts cannot exhaust the pool.
      await writeAudit(client, {
        action: "assign_conflict",
        actor,
        orderId,
        driverId,
        result: "conflict",
        detail: { reason: error instanceof Error ? error.message : "conflict", idempotencyKey },
      });
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function respondToOffer(
  pool: pg.Pool,
  assignmentId: string,
  driverId: string,
  decision: "accepted" | "rejected",
  actor = driverId,
) {
  await expireOffers(pool);
  const current = await pool.query("SELECT * FROM assignments WHERE id = $1", [assignmentId]);
  if (!current.rowCount) throw fail("Assignment not found.", 404);
  const assignment = current.rows[0];
  if (assignment.driver_id !== driverId) throw fail("This offer belongs to another driver.", 403);
  if (assignment.status === decision) return assignment;
  if (assignment.status !== "offered") throw fail("Offer is no longer open.", 409);

  if (decision === "accepted") {
    const updated = await pool.query(
      `UPDATE assignments SET status = 'accepted', updated_at = now()
       WHERE id = $1 AND status = 'offered' AND expires_at > now() RETURNING *`,
      [assignmentId],
    );
    if (!updated.rowCount) throw fail("Offer is no longer open.", 409);
    await appendEvent(pool, "assignment.accepted", "assignment", assignmentId, {
      orderId: assignment.order_id,
      driverId,
    });
    await writeAudit(pool, {
      action: "accept",
      actor,
      orderId: assignment.order_id,
      driverId,
      assignmentId,
      result: "accepted",
    });
    return updated.rows[0];
  }

  const changed = await pool.query(
    `WITH rejected AS (
       UPDATE assignments SET status = 'rejected', updated_at = now()
       WHERE id = $1 AND status = 'offered' AND expires_at > now()
       RETURNING order_id, driver_id
     )
     UPDATE orders o SET status = 'created', driver_id = NULL, updated_at = now()
     FROM rejected r WHERE o.id = r.order_id AND o.driver_id = r.driver_id AND o.status = 'assigned'`,
    [assignmentId],
  );
  if (!changed.rowCount) throw fail("Offer is no longer open.", 409);
  await appendEvent(pool, "assignment.rejected", "assignment", assignmentId, {
    orderId: assignment.order_id,
    driverId,
  });
  await writeAudit(pool, {
    action: "reject",
    actor,
    orderId: assignment.order_id,
    driverId,
    assignmentId,
    result: "rejected",
  });
  await appendEvent(pool, "order.status", "order", assignment.order_id, { from: "assigned", to: "created", reason: "rejected" });
  const rejected = await pool.query("SELECT * FROM assignments WHERE id = $1", [assignmentId]);
  return rejected.rows[0];
}

export async function activeOfferForDriver(pool: pg.Pool, driverId: string) {
  await expireOffers(pool);
  const result = await pool.query(
    `SELECT a.*, o.code,o.merchant,o.title,o.pickup_label,o.dropoff_label,o.customer_name,
       CASE WHEN a.status='accepted' THEN o.shipment END AS shipment, o.pickup_lat, o.pickup_lng, o.dropoff_lat, o.dropoff_lng, o.deadline, o.status AS order_status, o.eta_minutes
     FROM assignments a
     JOIN orders o ON o.id = a.order_id
     WHERE a.driver_id = $1 AND a.status IN ('offered', 'accepted')
     ORDER BY a.created_at DESC
     LIMIT 1`,
    [driverId],
  );
  return result.rows[0] ?? null;
}
