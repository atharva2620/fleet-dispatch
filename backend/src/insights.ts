import type pg from "pg";
import type { FactPack } from "./facts.js";
import { predictRoadKm } from "./roadModel.js";
import { dispatchScore, eligible } from "./suggest.js";

export type Driver = FactPack["drivers"][number];
export type Order = FactPack["orders"][number];

/** What the last answer was about, so follow-ups can refer to it. */
export type Focus = { driverId?: string; orderId?: string; orderIds?: string[]; driverIds?: string[] };
export type Offer = { orderId: string; code: string; title: string; driverId: string; driverName: string; version: string };
export type Insight = { status: "answered" | "unknown"; answer: string; ids: string[]; focus?: Focus; offers?: Offer[] };

export type DeskHistory = {
  delivered: { id: string; code: string; driverId: string | null; zoneName: string | null; createdAt: string; deliveredAt: string; deadline: string; sample: boolean; fare: number }[];
  created: { id: string; zoneId: string | null; at: string; sample: boolean }[];
  audit: { action: string; actor: string; orderId: string | null; driverId: string | null; at: string }[];
  notes: { id: string; driverId: string; transcript: string; type: string; location: string; delayMinutes: number; impact: { id: string; code: string; before: number; after: number }[]; at: string }[];
  details: Record<string, { value: number; fare: number; cash: boolean;
    quantity?: number; weight?: number; unitPrice?: number; proof?: boolean; photo?: boolean;
    createdAt?: string; payment?: string; plate?: string; hasFare?: boolean; hasValue?: boolean }>;
  timeline: { orderId: string; kind: string; driverId: string | null; to: string | null; before: number | null; after: number | null; at: string }[];
  track: { driverId: string; ago: number; lat: number; lng: number }[];
};

export const EMPTY_HISTORY: DeskHistory = { delivered: [], created: [], audit: [], notes: [], details: {}, timeline: [], track: [] };

export const MINUTE = 60_000;
const SPEED_KMH = 22;
export const STATUS: Record<string, string> = { created: "waiting for a driver", assigned: "assigned, not picked up yet", picked_up: "picked up", delivered: "delivered" };

export async function loadHistory(pool: pg.Pool): Promise<DeskHistory> {
  const [orders, audit, notes, details, timeline, track] = await Promise.all([
    pool.query(`SELECT o.id, o.code, o.status, o.driver_id, o.created_at, o.updated_at, o.deadline,
        o.idempotency_key LIKE 'demo-%' AS sample, COALESCE((o.shipment->>'fare')::numeric, 0) AS fare, z.id AS zone_id, z.name AS zone_name
      FROM orders o LEFT JOIN zones z ON ST_Covers(z.geom, o.pickup_geom)
      WHERE o.created_at > now() - interval '3 days' OR o.updated_at > now() - interval '3 days'`),
    pool.query("SELECT action, actor, order_id, driver_id, created_at FROM audit_log ORDER BY created_at DESC LIMIT 5000"),
    pool.query(`SELECT id, driver_id, transcript, note_type, location, delay_minutes, impact, created_at FROM voice_notes
      WHERE created_at > now() - interval '3 days' ORDER BY created_at DESC, id`),
    pool.query(`SELECT id, created_at, delivery_plate, delivery_photo IS NOT NULL AS proof,
        package_photo IS NOT NULL AS photo, shipment->>'weight' AS weight, shipment->>'quantity' AS quantity,
        shipment->>'unitPrice' AS price, shipment->>'payment' AS payment, shipment->>'fare' IS NOT NULL AS has_fare,
        COALESCE((shipment->>'quantity')::numeric, 0) * COALESCE((shipment->>'unitPrice')::numeric, 0) AS value,
        COALESCE((shipment->>'fare')::numeric, 0) AS fare, shipment->>'payment' = 'Cash on delivery' AS cash FROM orders`),
    pool.query(`SELECT COALESCE(payload->>'orderId', entity_id) AS order_id, kind, payload, created_at FROM events
      WHERE entity_type IN ('order', 'assignment') ORDER BY created_at DESC, seq DESC LIMIT 5000`),
    pool.query(`SELECT d.id, m.ago, p.lat, p.lng FROM drivers d CROSS JOIN unnest(ARRAY[1,2,3,5,8,10,15,20,30]) AS m(ago)
      CROSS JOIN LATERAL (SELECT lat, lng FROM driver_pings WHERE driver_id = d.id AND recorded_at <= now() - m.ago * interval '1 minute'
        AND recorded_at > now() - (m.ago + 1) * interval '1 minute' ORDER BY recorded_at DESC LIMIT 1) p ORDER BY m.ago`),
  ]);
  const iso = (value: unknown) => new Date(value as string).toISOString();
  return {
    delivered: orders.rows.filter((row) => row.status === "delivered").map((row) => ({
      id: row.id, code: row.code, driverId: row.driver_id, zoneName: row.zone_name, createdAt: iso(row.created_at),
      deliveredAt: iso(row.updated_at), deadline: iso(row.deadline), sample: row.sample, fare: Number(row.fare),
    })),
    created: orders.rows.map((row) => ({ id: row.id, zoneId: row.zone_id, at: iso(row.created_at), sample: row.sample })),
    audit: audit.rows.map((row) => ({ action: row.action, actor: row.actor, orderId: row.order_id, driverId: row.driver_id, at: iso(row.created_at) })),
    notes: notes.rows.map((row) => ({
      id: row.id, driverId: row.driver_id, transcript: row.transcript, type: row.note_type, location: row.location,
      delayMinutes: Number(row.delay_minutes), impact: row.impact ?? [], at: iso(row.created_at),
    })),
    details: Object.fromEntries(details.rows.map((row) => [row.id, { value: Number(row.value), fare: Number(row.fare), cash: Boolean(row.cash),
      quantity: row.quantity == null ? undefined : Number(row.quantity), weight: row.weight == null ? undefined : Number(row.weight),
      unitPrice: row.price == null ? undefined : Number(row.price), proof: row.proof, photo: row.photo,
      createdAt: row.created_at.toISOString(), payment: row.payment, plate: row.delivery_plate,
      hasValue: row.quantity != null && row.price != null, hasFare: row.has_fare }])),
    timeline: timeline.rows.reverse().map((row) => ({
      orderId: row.order_id, kind: row.kind, driverId: row.payload.driverId ?? null, to: row.payload.to ?? null,
      before: row.payload.before ?? null, after: row.payload.after ?? null, at: iso(row.created_at),
    })),
    track: track.rows.map((row) => ({ driverId: row.id, ago: Number(row.ago), lat: Number(row.lat), lng: Number(row.lng) })),
  };
}

export const clock = (time: number) => new Date(time).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) + " IST";
const dayKey = (time: number) => new Date(time).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
export const named = (driver: Driver) => `${driver.name ? driver.name + " " : ""}${driver.id}`;
export const titled = (order: Order) => `${order.code} ${order.title}`;
export const list = (rows: string[]) => rows.map((row) => `\n- ${row}`).join("");
export const travel = (aLat: number, aLng: number, bLat: number, bLng: number) => Math.max(1, Math.round((predictRoadKm(aLat, aLng, bLat, bLng) / SPEED_KMH) * 60));
export const located = (driver: Driver | undefined): driver is Driver => Boolean(driver?.updatedAt) && Number.isFinite(driver?.lat) && Number.isFinite(driver?.lng);
export const active = (order: Order) => order.status === "assigned" || order.status === "picked_up";

export function liveEta(pack: FactPack, history: DeskHistory, order: Order) {
  const driver = pack.drivers.find((row) => row.id === order.driverId);
  if (!active(order) || !located(driver) || !Number.isFinite(order.dropoffLat) || !Number.isFinite(order.pickupLat)) {
    return { minutes: order.etaMinutes, live: false };
  }
  if (order.status === "assigned") {
    return { minutes: travel(driver.lat, driver.lng, order.pickupLat, order.pickupLng) + order.etaMinutes, live: true };
  }
  const reported = history.notes.flatMap((note) => note.impact).filter((row) => row.id === order.id).reduce((sum, row) => sum + row.after - row.before, 0);
  return { minutes: travel(driver.lat, driver.lng, order.dropoffLat, order.dropoffLng) + reported, live: true };
}

export const isSameDay = (a: number, b: number) => dayKey(a) === dayKey(b);
export const timing = (slack: number) => (slack >= 0 ? `${Math.floor(slack)} min to spare` : `about ${Math.ceil(-slack)} min late`);
export const jobOf = (pack: FactPack, id: string) => pack.orders.find((row) => row.driverId === id && active(row));

export function urgency(pack: FactPack, history: DeskHistory, row: Order, now: number) {
  const best = row.status === "created" ? rank(pack, row, now)[0] : undefined;
  const need = row.status === "created" ? (best?.pickup ?? 0) + row.etaMinutes : liveEta(pack, history, row).minutes;
  return { order: row, best, need, slack: (Date.parse(row.deadline) - now) / MINUTE - need };
}

export function rank(pack: FactPack, order: Order, now: number, exclude = "") {
  const holder = order.status === "picked_up" ? pack.drivers.find((row) => row.id === order.driverId) : undefined;
  const [lat, lng] = located(holder) ? [holder.lat, holder.lng] : [order.pickupLat, order.pickupLng];
  return pack.drivers
    .filter((driver) => eligible(driver) && driver.id !== exclude)
    .map((driver) => {
      const km = predictRoadKm(driver.lat, driver.lng, lat, lng);
      const pickup = Math.max(1, Math.round((km / SPEED_KMH) * 60));
      const slack = (Date.parse(order.deadline) - now) / MINUTE - pickup - order.etaMinutes;
      return { driver, km, pickup, slack, score: dispatchScore(km, Boolean(order.zoneId && order.zoneId === driver.zoneId), driver, slack) };
    })
    .sort((a, b) => b.score - a.score || a.km - b.km || a.driver.id.localeCompare(b.driver.id));
}

/** Minimum-cost matching. Requires rows <= columns; returns the column chosen for each row. */
export function matchAll(cost: number[][]): number[] {
  const n = cost.length;
  const m = cost[0]?.length ?? 0;
  const u = Array(n + 1).fill(0);
  const v = Array(m + 1).fill(0);
  const owner = Array(m + 1).fill(0);
  const way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i += 1) {
    owner[0] = i;
    let column = 0;
    const least = Array(m + 1).fill(Infinity);
    const used = Array(m + 1).fill(false);
    do {
      used[column] = true;
      const row = owner[column];
      let delta = Infinity;
      let next = 0;
      for (let j = 1; j <= m; j += 1) {
        if (used[j]) continue;
        const reduced = cost[row - 1][j - 1] - u[row] - v[j];
        if (reduced < least[j]) { least[j] = reduced; way[j] = column; }
        if (least[j] < delta) { delta = least[j]; next = j; }
      }
      for (let j = 0; j <= m; j += 1) {
        if (used[j]) { u[owner[j]] += delta; v[j] -= delta; } else least[j] -= delta;
      }
      column = next;
    } while (owner[column] !== 0);
    do { const previous = way[column]; owner[column] = owner[previous]; column = previous; } while (column);
  }
  const chosen = Array(n).fill(-1);
  for (let j = 1; j <= m; j += 1) if (owner[j]) chosen[owner[j] - 1] = j - 1;
  return chosen;
}

const offer = (order: Order, driver: Driver): Offer => ({ orderId: order.id, code: order.code, title: order.title, driverId: driver.id, driverName: driver.name, version: order.updatedAt });

export type InsightRequest = {
  question: string;
  driver?: Driver;
  order?: Order;
  /** True when the driver or order was written in this question, not carried from an earlier turn. */
  explicit: boolean;
  zoneIds?: string[];
};

export function insight(pack: FactPack, history: DeskHistory, request: InsightRequest, now = Date.now()): Insight | null {
  const q = request.question.toLowerCase();
  const { driver, order, zoneIds } = request;
  const inZone = (id: string | null) => !zoneIds || (id !== null && zoneIds.includes(id));
  const open = pack.orders.filter((row) => row.status !== "delivered" && inZone(row.zoneId));
  const waiting = open.filter((row) => row.status === "created");
  const measured = (row: Order) => urgency(pack, history, row, now);
  const driverName = (id: string | null) => { const row = pack.drivers.find((d) => d.id === id); return row ? named(row) : id ?? "Unknown driver"; };
  const isToday = (iso: string) => dayKey(Date.parse(iso)) === dayKey(now);
  const todayNotes = history.notes.filter((note) => isToday(note.at));
  const reply = (answer: string, ids: (string | null | undefined)[] = [], extra: Partial<Insight> = {}): Insight =>
    ({ status: "answered", answer, ids: [...new Set(ids.filter((id): id is string => Boolean(id)))], ...extra });
  const missing = (answer: string, ids: (string | null | undefined)[] = [], extra: Partial<Insight> = {}) => reply(answer, ids, { status: "unknown", ...extra });
  const minutesAsked = () => {
    const match = q.match(/(\d+)\s*(min|hour|hr)/);
    if (match) return Number(match[1]) * (match[2] === "min" ? 1 : 60);
    return /half (?:an )?hour/.test(q) ? 30 : /\bhour\b/.test(q) ? 60 : 30;
  };
  // Facts this desk does not record.
  if (/\bcancel/.test(q) && /\b(?:why|reason|who)\b/.test(q)) {
    const premise = order ? `${titled(order)} is not cancelled. It is ${STATUS[order.status]}. ` : "";
    return missing(`${premise}This desk has no cancelled status and records no cancellation reasons.`, [order?.id], { focus: { orderId: order?.id } });
  }
  if (/\b(?:fuel|petrol|diesel)\b|\bbattery (?:level|charge)|\bphone battery\b/.test(q)) return missing("Fuel and battery levels are not recorded for any driver, so I cannot rank them. The desk has position, GPS quality, availability and current job.");
  if (/\b(?:profit|margin|earnings|revenue|income|sales|turnover)\b/.test(q)) {
    const done = history.delivered.filter((row) => isToday(row.deliveredAt));
    return missing(`Profit cannot be calculated because costs are not recorded. Delivery fares on the ${plural(done.length, "order")} delivered today add up to ₹${done.reduce((sum, row) => sum + row.fare, 0)}. That is fares only, not profit.`, done.map((row) => row.id));
  }
  if (/\bweather\b|\brain(?:ing)?\b.*\b(?:now|today|will)\b|\b(?:rating|satisfaction|salary|wage)s?\b/.test(q)) return missing("That is not recorded on this desk. There is no weather, customer rating or pay data.");
  if (/\btraffic\b/.test(q) && !/\bdelay|\bminutes?\b|\bincident|\bnotes?\b/.test(q)) {
    const reports = todayNotes.filter((note) => /traffic|jam|congest/i.test(note.transcript));
    return missing(`There is no live traffic feed, so I cannot show current conditions.${reports.length ? ` Drivers mentioned traffic in ${plural(reports.length, "voice note")} today:${list(reports.map((note) => `${driverName(note.driverId)} at ${clock(Date.parse(note.at))}: "${note.transcript}"`))}` : " No driver reported traffic today."}`, reports.map((note) => note.driverId));
  }

  // Requests that change the board. These only build a proposal for the dispatcher to confirm.
  if (/\b(?:cancel|delete)\b/.test(q)) {
    const targets = order && request.explicit ? [order] : /overdue|late|delayed/.test(q) ? open.filter((row) => row.late) : [];
    return missing(`Nothing was cancelled. This desk has no cancel action.${targets.length ? ` These are the orders you mean:${list(targets.map((row) => `${titled(row)}, ${STATUS[row.status]}, due ${clock(Date.parse(row.deadline))}`))}` : ""}`, targets.map((row) => row.id));
  }
  const command = q.match(/^(?:please\s+|can you\s+|could you\s+|now\s+|go ahead and\s+)*(assign|reassign|re-assign|allocate|offer|give|dispatch)\b/)?.[1];
  if (command?.startsWith("re")) {
    const risky = (order && request.explicit ? [order] : open).map(measured).filter((row) => (order && request.explicit) || row.slack < 0 || row.order.late);
    const locked = risky.filter((row) => row.order.status !== "created");
    const free = risky.filter((row) => row.order.status === "created");
    if (!risky.length) return reply("No open delivery is currently projected to miss its deadline, so there is nothing to reassign.");
    const planned = plan(free.map((row) => row.order));
    return reply(`${risky.length === 1 ? "1 delivery is" : `${risky.length} deliveries are`} in scope. Nothing has been sent yet.${planned.text}${locked.length ? `\nThese already have a driver, and the desk cannot move a job after an offer is sent:${list(locked.map((row) => `${titled(row.order)} with ${driverName(row.order.driverId)}, ${timing(row.slack)}`))}` : ""}`,
      [...planned.ids, ...locked.flatMap((row) => [row.order.id, row.order.driverId])], { offers: planned.offers });
  }
  if (command && !(order && request.explicit) && /\b(?:all|every|each|pending|waiting|unassigned)\b/.test(q)) return optimise();
  if (command) {
    if (!order) return missing("Which order should I prepare? Give its code, for example PN-2101.");
    if (order.status !== "created") return reply(`${titled(order)} is ${STATUS[order.status]}${order.driverId ? ` with ${driverName(order.driverId)}` : ""}, so it cannot be assigned again.`, [order.id, order.driverId], { focus: { orderId: order.id, driverId: order.driverId ?? undefined } });
    const ranked = rank(pack, order, now);
    const wanted = driver && request.explicit && /\bdrv-|\bto\b/.test(q) ? driver : undefined;
    if (wanted && !ranked.some((row) => row.driver.id === wanted.id)) return impact(wanted, order);
    const pick = wanted ? ranked.find((row) => row.driver.id === wanted.id) : /near|clos/.test(q) ? [...ranked].sort((a, b) => a.km - b.km)[0] : ranked[0];
    if (!pick) return missing(`No available driver can take ${order.code} right now.`, [order.id]);
    return reply(`Ready to offer ${titled(order)} to ${named(pick.driver)}. Nothing has been sent yet.${list([
      `${pick.km.toFixed(1)} km by road, about ${pick.pickup} min to pickup`,
      `Estimated delivery ${clock(now + (pick.pickup + order.etaMinutes) * MINUTE)}, deadline ${clock(Date.parse(order.deadline))}`,
      "The driver gets 30 seconds to accept",
    ])}`, [order.id, pick.driver.id], { offers: [offer(order, pick.driver)], focus: { orderId: order.id, driverId: pick.driver.id } });
  }

  // Voice notes and incidents.
  if (/\bvoice\b|\b(?:latest|last|recent) (?:note|report)\b/.test(q)) {
    const note = history.notes[0];
    if (!note) return reply("No voice note has been received in the last three days.");
    const job = jobOf(pack, note.driverId);
    const changed = note.impact.map((row) => `${row.code}: ETA ${row.before} to ${row.after} min`);
    return reply(`The latest voice note is from ${driverName(note.driverId)} at ${clock(Date.parse(note.at))}: "${note.transcript}"\n${changed.length ? `It changed ${plural(changed.length, "order")}:${list(changed)}` : `It affects no orders. No ETA was changed${job ? `, although this driver is on ${titled(job)}` : " and this driver has no active job"}.`}`,
      [note.driverId, ...note.impact.map((row) => row.id), job?.id], { focus: { driverId: note.driverId, orderId: note.impact[0]?.id ?? job?.id } });
  }
  if (/\bbreak ?downs?\b|\bbroken?\b|\bpunctur|\bflat t[iy]re|\baccidents?\b/.test(q)) {
    const incidents = todayNotes.filter((note) => /break ?down|broke|punctur|flat t[iy]re|accident|engine/i.test(note.transcript));
    if (!incidents.length) return reply("No breakdown or puncture has been reported today.");
    const ids: (string | null | undefined)[] = [];
    const lines = incidents.map((note) => {
      const job = jobOf(pack, note.driverId);
      ids.push(note.driverId, job?.id);
      if (!job) return `${driverName(note.driverId)}: "${note.transcript}" No active order, so nobody needs replacing`;
      const options = rank(pack, job, now, note.driverId).slice(0, 3);
      ids.push(...options.map((row) => row.driver.id));
      return `${titled(job)} with ${driverName(note.driverId)}. Alternatives: ${options.map((row) => `${named(row.driver)} (${row.pickup} min away)`).join(", ") || "none available"}`;
    });
    return reply(`${plural(incidents.length, "breakdown report")} today:${list(lines)}`, ids);
  }
  if (/\bdelay|\bminutes\b/.test(q) && /\btraffic|\bincidents?\b|\bcaused?\b|\breported\b/.test(q)) {
    const delays = todayNotes.filter((note) => note.delayMinutes > 0);
    const traffic = delays.filter((note) => /traffic|jam|congest/i.test(note.transcript));
    const total = (rows: typeof delays) => rows.reduce((sum, note) => sum + note.delayMinutes, 0);
    const applied = delays.flatMap((note) => note.impact).reduce((sum, row) => sum + row.after - row.before, 0);
    return reply(`Drivers reported ${total(traffic)} min of traffic delay today, from ${plural(traffic.length, "voice note")}. All causes together come to ${total(delays)} min:${list(delays.map((note) => `${driverName(note.driverId)}, ${note.delayMinutes} min: "${note.transcript}"`))}\nThese reports added ${applied} min to order ETAs.`, delays.map((note) => note.driverId));
  }

  // History.
  const days = (key: string) => {
    const done = history.delivered.filter((row) => dayKey(Date.parse(row.deliveredAt)) === key);
    const audit = (action: string) => history.audit.filter((row) => row.action === action && dayKey(Date.parse(row.at)) === key).length;
    return {
      created: history.created.filter((row) => dayKey(Date.parse(row.at)) === key).length, delivered: done.length,
      onTime: done.filter((row) => row.deliveredAt <= row.deadline).length, rejected: audit("reject"), expired: audit("expiry"),
      delay: history.notes.filter((note) => dayKey(Date.parse(note.at)) === key).reduce((sum, note) => sum + note.delayMinutes, 0),
    };
  };
  if (/\byesterday/.test(q)) {
    const a = days(dayKey(now));
    const b = days(dayKey(now - 24 * 60 * MINUTE));
    const rows: [string, number, number][] = [["Orders created", a.created, b.created], ["Delivered", a.delivered, b.delivered], ["Delivered on time", a.onTime, b.onTime], ["Offers rejected", a.rejected, b.rejected], ["Offers expired", a.expired, b.expired], ["Reported delay minutes", a.delay, b.delay]];
    if (rows.every((row) => row[2] === 0)) return missing(`There is nothing to compare: the desk has no records for yesterday. Today so far:${list(rows.map(([label, today]) => `${label}: ${today}`))}`);
    return reply(`Today so far against all of yesterday:${list(rows.map(([label, today, before]) => `${label}: ${today} today, ${before} yesterday`))}`);
  }
  if (/\b(?:reject|declin|refus)/.test(q)) {
    const counts = new Map<string, number>();
    for (const row of history.audit) if (row.action === "reject" && row.driverId && (!/today/.test(q) || isToday(row.at))) counts.set(row.driverId, (counts.get(row.driverId) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1]);
    if (!top.length) return reply("No driver has rejected an assignment.");
    const tied = top.filter((row) => row[1] === top[0][1]);
    return reply(`${tied.map((row) => driverName(row[0])).join(", ")} ${tied.length > 1 ? "are tied for" : "has"} the most rejections, with ${top[0][1]}${tied.length > 1 ? " each" : ""}. The audit log has ${plural(top.reduce((sum, row) => sum + row[1], 0), "rejection")} in total.`, tied.map((row) => row[0]));
  }
  if (/\b(?:average|avg|mean)\b/.test(q) && /\bdeliver|\btime\b/.test(q)) {
    const done = history.delivered.filter((row) => !row.sample && (!/today/.test(q) || isToday(row.deliveredAt)));
    const samples = history.delivered.length - history.delivered.filter((row) => !row.sample).length;
    const note = samples ? ` ${plural(samples, "seeded sample delivery").replace("deliverys", "deliveries")} left out because ${samples === 1 ? "it has" : "they have"} no real timings.` : "";
    if (!done.length) return missing(`No average is available yet. No delivery with real timings has been completed in the last three days.${note}`);
    const mean = (rows: typeof done) => Math.round(rows.reduce((sum, row) => sum + Date.parse(row.deliveredAt) - Date.parse(row.createdAt), 0) / rows.length / MINUTE);
    const zones = [...new Set(done.map((row) => row.zoneName ?? "Outside zones"))];
    return reply(`Average time from order created to delivered is ${mean(done)} min across ${done.length} deliveries in the last three days.${list(zones.map((zone) => { const rows = done.filter((row) => (row.zoneName ?? "Outside zones") === zone); return `${zone}: ${mean(rows)} min over ${rows.length}`; }))}${note ? "\n" + note.trim() : ""}`);
  }
  if (/\bperform|\b(?:best|top|star) drivers?\b.*\b(?:today|week|so far)\b|\bmost deliver/.test(q)) {
    const done = history.delivered.filter((row) => isToday(row.deliveredAt) && row.driverId);
    if (!done.length) return missing("Nobody has completed a delivery today, so there is no best performer yet.");
    const board = [...new Set(done.map((row) => row.driverId))].map((id) => {
      const mine = done.filter((row) => row.driverId === id);
      return { id, count: mine.length, onTime: mine.filter((row) => row.deliveredAt <= row.deadline).length };
    }).sort((a, b) => b.onTime - a.onTime || b.count - a.count);
    const tied = board.filter((row) => row.onTime === board[0].onTime && row.count === board[0].count);
    return reply(`${tied.length > 1 ? `There is no single best performer today. ${tied.length} drivers are tied` : `${driverName(board[0].id)} leads today`}, ranked by on-time deliveries and then total:${list(board.slice(0, 5).map((row) => `${driverName(row.id)}: ${row.count} delivered, ${row.onTime} on time`))}${done.length < 10 ? `\nThis rests on only ${done.length} deliveries${done.every((row) => history.delivered.find((d) => d.id === row.id)?.sample) ? ", all seeded samples" : ""}, so it is weak evidence.` : ""}`, board.slice(0, 5).map((row) => row.id));
  }

  // Forecasts.
  if (/\bshort(?:age|fall)?\b|\brun out of drivers\b|\bnot enough drivers\b/.test(q)) {
    const horizon = minutesAsked();
    const zones = pack.zones.filter((zone) => inZone(zone.id)).map((zone) => {
      const free = pack.drivers.filter((row) => row.zoneId === zone.id && eligible(row) && !row.stale).length;
      const need = waiting.filter((row) => row.zoneId === zone.id).length;
      const recent = history.created.filter((row) => !row.sample && row.zoneId === zone.id && now - Date.parse(row.at) < 60 * MINUTE).length;
      return { zone, free, need, incoming: Math.round((recent * horizon) / 60) };
    }).sort((a, b) => a.free - a.need - a.incoming - (b.free - b.need - b.incoming));
    const short = zones.filter((row) => row.free < row.need + row.incoming);
    return reply(`${short.length ? `${short.map((row) => row.zone.name).join(", ")} may run short of drivers in the next ${horizon} min.` : zoneIds ? `${zones.map((row) => row.zone.name).join(", ")} should have enough drivers for the next ${horizon} min.` : `No zone is projected to run short in the next ${horizon} min. ${zones[0]?.zone.name} has the smallest margin.`}${list(zones.map((row) => `${row.zone.name}: ${row.free} free, ${row.need} waiting, ${row.incoming} new expected`))}\nNew orders are projected from the last hour. Drivers can still move between zones.`, zones.map((row) => row.zone.id));
  }
  if (/\b(?:delay|late\b|miss)/.test(q) && /\b(?:next|within|coming)\b|\blikely\b|\bpredict|\bforecast|\bexpected\b/.test(q) && !(order && request.explicit)) {
    const horizon = minutesAsked();
    const end = now + horizon * MINUTE;
    const overdue = open.filter((row) => row.late);
    const rest = open.filter((row) => !row.late && Date.parse(row.deadline) <= end).map(measured);
    const certain = rest.filter((row) => row.slack < 0);
    const avoidable = rest.filter((row) => row.slack >= 0 && row.order.status === "created");
    return reply(`${certain.length + avoidable.length ? plural(certain.length + avoidable.length, "more order") : "No more orders"} could become late in the next ${horizon} min, on top of ${overdue.length} already late.${list([
      ...overdue.map((row) => `${titled(row)}: already late, ${STATUS[row.status]}`),
      ...certain.map((row) => `${titled(row.order)}: projected ${timing(row.slack)}`),
      ...avoidable.map((row) => `${titled(row.order)}: avoidable if a driver is assigned by ${clock(now + row.slack * MINUTE)}`),
    ])}`, [...overdue.map((row) => row.id), ...rest.map((row) => row.order.id)]);
  }
  if (order && /\bprobab|\bchances?\b|\blikel|\bodds\b|\bon time\b|\bmake it\b/.test(q)) {
    const focus = { orderId: order.id, driverId: order.driverId ?? undefined };
    if (order.status === "delivered") return reply(`${titled(order)} has already been delivered.`, [order.id], { focus });
    if (order.late) return reply(`0%. ${titled(order)} already passed its deadline of ${clock(Date.parse(order.deadline))}.`, [order.id], { focus });
    const row = measured(order);
    if (order.status === "created" && !row.best) return missing(`${titled(order)} has no driver and none is available, so I cannot estimate its arrival.`, [order.id], { focus });
    const recent = history.notes.filter((note) => note.driverId === order.driverId && !note.impact.length && now - Date.parse(note.at) < 60 * MINUTE).reduce((sum, note) => sum + note.delayMinutes, 0);
    const slack = row.slack - recent;
    const spread = Math.max(4, row.need * 0.35);
    const chance = Math.min(99, Math.max(1, Math.round(100 / (1 + Math.exp((-1.7 * slack) / spread)))));
    return reply(`About ${chance}% for ${titled(order)}${order.status === "created" ? `, if ${named(row.best!.driver)} is assigned now` : ""}.${list([
      `Estimated arrival ${clock(now + (row.need + recent) * MINUTE)}, deadline ${clock(Date.parse(order.deadline))}`,
      timing(slack),
    ])}\nThis is an estimate from distance and time left, assuming about ±${Math.round(spread)} min of travel variation. It is not calibrated on past deliveries.`, [order.id, order.driverId ?? row.best?.driver.id], { focus });
  }

  // Decisions.
  if (/\bpriorit|\burgent|\bcritical\b|\bfocus on\b/.test(q)) {
    const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
    const asked = q.match(/\b(\d|one|two|three|four|five)\b/)?.[1] ?? "three";
    const top = open.map(measured).sort((a, b) => a.slack - b.slack).slice(0, words[asked] ?? Number(asked));
    if (!top.length) return reply("There is no open order to prioritize.");
    return reply(`Handle these first, in this order:${list(top.map((row) => `${titled(row.order)}: ${row.order.late ? `overdue since ${clock(Date.parse(row.order.deadline))}` : `due ${clock(Date.parse(row.order.deadline))}, ${timing(row.slack)}`}. ${row.order.status === "created" ? `No driver yet${row.best ? `; best option ${named(row.best.driver)}, ${row.best.pickup} min from pickup` : ""}` : `With ${driverName(row.order.driverId)}`}`))}\nRanked by time left after travel to pickup and the delivery trip.`, top.flatMap((row) => [row.order.id, row.order.driverId ?? row.best?.driver.id]), { focus: { orderId: top[0].order.id } });
  }
  if (driver && order && (/\bif\b|\baffect|\bimpact|\bhappens?\b/.test(q))) return impact(driver, order);
  if (/\boptimi[sz]/.test(q) || (/\bassign(?:ments?|ing)?\b/.test(q) && /\b(?:all|every|simultaneous\w*)\b/.test(q) && /\b(?:pending|waiting|unassigned|orders)\b/.test(q))) return optimise();
  if (/\breplac|\btake over\b|\bcover for\b|\bsubstitut|\balternatives?\b|\binstead of\b|\bswap\b/.test(q) && (driver || order)) {
    const job = order && active(order) ? order : driver ? jobOf(pack, driver.id) : undefined;
    if (!job) return reply(`${driver ? named(driver) : order!.code} has no active job, so no replacement is needed.`, [driver?.id, order?.id], { focus: { driverId: driver?.id, orderId: order?.id } });
    const options = rank(pack, job, now, job.driverId ?? "").slice(0, 3);
    return reply(`${options.length ? `Best replacements for ${driverName(job.driverId)} on ${titled(job)}` : `No free driver can replace ${driverName(job.driverId)} on ${titled(job)}`}${options.length ? ":" + list(options.map((row) => `${named(row.driver)}: ${row.km.toFixed(1)} km, about ${row.pickup} min to the ${job.status === "picked_up" ? "current driver for a handover" : "pickup"}`)) : "."}\nThe desk cannot move a job after an offer is sent, so this needs a call to both drivers.`, [job.id, job.driverId, ...options.map((row) => row.driver.id)], { focus: { driverId: job.driverId ?? undefined, orderId: job.id } });
  }
  if ((/\b(?:best|ideal|optimal|suitable|nearest|closest|recommend\w*)\b|\bright (?:driver|choice|person)\b/.test(q) && /\bdrivers?\b|\bwho\b|\bchoice\b/.test(q)) || (order && /\bwho (?:can|should|could)\b/.test(q))) {
    const target = order && order.status === "created" ? order : request.explicit && order ? undefined : waiting.map(measured).sort((a, b) => a.slack - b.slack)[0]?.order;
    if (!target) return reply(order ? `${titled(order)} is ${STATUS[order.status]}${order.driverId ? ` with ${driverName(order.driverId)}` : ""}.` : "No order is waiting for a driver.", [order?.id, order?.driverId]);
    const ranked = rank(pack, target, now);
    const options = (/near|clos/.test(q) ? [...ranked].sort((a, b) => a.km - b.km) : ranked).slice(0, 3);
    if (!options.length) return missing(`No available driver can take ${target.code} right now.`, [target.id]);
    const done = (id: string) => history.delivered.filter((row) => row.driverId === id && isToday(row.deliveredAt)).length;
    return reply(`${named(options[0].driver)} is the best choice for ${titled(target)}${target === order ? "" : ", the most urgent waiting order"}.${list(options.map((row) => `${named(row.driver)}: ${row.km.toFixed(1)} km, ${row.pickup} min to pickup, no active job, ${done(row.driver.id)} delivered today, ${target.late ? "deadline already passed" : timing(row.slack)}`))}`, [target.id, ...options.map((row) => row.driver.id)], { focus: { orderId: target.id, driverId: options[0].driver.id, driverIds: options.map((row) => row.driver.id) } });
  }

  // Follow-ups about one driver or order.
  const subject = order && (request.explicit || !driver) ? order : driver ? jobOf(pack, driver.id) : order;
  if ((driver || order) && /\beta\b|\bhow long\b|\bwhen\b|\bfinish|\bwhat time\b|\barriv|\bhow much time\b/.test(q)) {
    if (!subject) return reply(`${named(driver!)} has no active job, so there is no finish time.`, [driver!.id], { focus: { driverId: driver!.id } });
    const focus = { orderId: subject.id, driverId: subject.driverId ?? undefined };
    if (subject.status === "delivered") return reply(`${titled(subject)} has already been delivered.`, [subject.id, subject.driverId], { focus });
    if (subject.status === "created") return reply(`${titled(subject)} has no driver yet, so it has no arrival time. The delivery trip itself is ${subject.etaMinutes} min, and the deadline is ${clock(Date.parse(subject.deadline))}.`, [subject.id], { focus });
    const eta = liveEta(pack, history, subject);
    return reply(`${driverName(subject.driverId)} should finish ${titled(subject)} around ${clock(now + eta.minutes * MINUTE)}. ETA ${eta.minutes} min${eta.live ? " from the current position" : ", using the booked trip time"}.${list([
      `Status: ${STATUS[subject.status]}`,
      `Going to ${subject.dropoffLabel ?? "the drop-off"}`,
      `Deadline ${clock(Date.parse(subject.deadline))}, ${timing((Date.parse(subject.deadline) - now) / MINUTE - eta.minutes)}`,
    ])}`, [subject.id, subject.driverId], { focus });
  }
  if (driver && /\bassignment\b|\bcurrent (?:job|order|task|delivery)\b|\bworking on\b|\bcarrying\b|\border details?\b/.test(q)) {
    const job = jobOf(pack, driver.id);
    if (!job) return reply(`${named(driver)} has no active job.`, [driver.id], { focus: { driverId: driver.id } });
    return reply(`${named(driver)} is on ${titled(job)}.${list([`Status: ${STATUS[job.status]}`, `From ${job.pickupLabel ?? "pickup"} to ${job.dropoffLabel ?? "drop-off"}`, `Customer: ${job.customerName ?? "not recorded"}`, `ETA ${liveEta(pack, history, job).minutes} min, deadline ${clock(Date.parse(job.deadline))}`])}`, [driver.id, job.id], { focus: { driverId: driver.id, orderId: job.id } });
  }
  return null;

  function plan(orders: Order[]) {
    const sorted = orders.map(measured).sort((a, b) => a.slack - b.slack).map((row) => row.order);
    const drivers = pack.drivers.filter(eligible);
    const chosen = sorted.slice(0, drivers.length);
    if (!chosen.length) return { text: orders.length ? "\nNo driver is available for the waiting orders." : "", offers: [] as Offer[], ids: [] as string[], minutes: 0 };
    const options = chosen.map((row) => { const byId = new Map(rank(pack, row, now).map((item) => [item.driver.id, item])); return drivers.map((d) => byId.get(d.id)!); });
    const picks = matchAll(options.map((row) => row.map((item) => item.pickup + 5 * Math.max(0, -item.slack) + (item.driver.stale ? 10 : 0) + (item.driver.quality === "good" ? 0 : 3)))).map((column, i) => ({ order: chosen[i], ...options[i][column] }));
    return {
      text: list(picks.map((row) => `${titled(row.order)} to ${named(row.driver)}: ${row.pickup} min to pickup, ${row.order.late ? "deadline already passed" : timing(row.slack)}`)) + (sorted.length > chosen.length ? `\n${plural(sorted.length - chosen.length, "order")} must wait because no more drivers are free.` : ""),
      offers: picks.map((row) => offer(row.order, row.driver)), ids: picks.flatMap((row) => [row.order.id, row.driver.id]), minutes: picks.reduce((sum, row) => sum + row.pickup, 0),
    };
  }

  function optimise(): Insight {
    if (!waiting.length) return reply("No order is waiting for a driver, so there is nothing to optimize.");
    const result = plan(waiting);
    return reply(`Best plan for ${plural(waiting.length, "waiting order")}, matched together so no driver is used twice. Nothing has been sent yet.${result.text}\nTotal travel to pickups: ${result.minutes} min. The plan reduces lateness first, then travel time.`, result.ids, { offers: result.offers });
  }

  function impact(who: Driver, target: Order): Insight {
    const focus = { driverId: who.id, orderId: target.id };
    if (target.status !== "created") return reply(`${titled(target)} is already ${STATUS[target.status]}${target.driverId ? ` with ${driverName(target.driverId)}` : ""}, so it cannot be offered to ${named(who)}.`, [who.id, target.id, target.driverId], { focus });
    const job = jobOf(pack, who.id);
    const ranked = rank(pack, target, now, who.id);
    const better = ranked[0] ? `${named(ranked[0].driver)} is free and ${ranked[0].pickup} min from the pickup` : "No other driver is free";
    if (job) {
      const first = liveEta(pack, history, job).minutes;
      const second = travel(job.dropoffLat, job.dropoffLng, target.pickupLat, target.pickupLng) + target.etaMinutes;
      return reply(`${named(who)} cannot take ${target.code} now. The desk allows one active job per driver, so the offer would be refused and other deliveries would not change.${list([
        `Current job: ${titled(job)}, about ${first} min left`,
        `If ${target.code} waited for that to finish: delivered around ${clock(now + (first + second) * MINUTE)}, deadline ${clock(Date.parse(target.deadline))}, ${timing((Date.parse(target.deadline) - now) / MINUTE - first - second)}`,
        better,
      ])}`, [who.id, target.id, job.id, ranked[0]?.driver.id], { focus });
    }
    if (!eligible(who)) return reply(`${named(who)} is ${who.paused ? "on a break" : "not available"}, so the offer would be refused. ${better}.`, [who.id, target.id, ranked[0]?.driver.id], { focus });
    const mine = rank(pack, target, now).find((row) => row.driver.id === who.id)!;
    const others = pack.orders.filter((row) => row.status === "created" && row.id !== target.id).map((row) => ({ row, ranked: rank(pack, row, now) })).filter((item) => item.ranked[0]?.driver.id === who.id);
    const left = pack.drivers.filter((row) => row.id !== who.id && row.zoneId === who.zoneId && eligible(row)).length;
    return reply(`${named(who)} is free and could deliver ${titled(target)} around ${clock(now + (mine.pickup + target.etaMinutes) * MINUTE)}, ${target.late ? "after its deadline" : timing(mine.slack)}.${list([
      ...(others.length ? others.map((item) => `${titled(item.row)} loses its first choice${item.ranked[1] ? `; next is ${named(item.ranked[1].driver)}, ${item.ranked[1].pickup} min from pickup instead of ${item.ranked[0].pickup}` : " and has no other driver"}`) : ["No other waiting order depends on this driver"]),
      `${who.zoneName ?? "The area outside the zones"} would keep ${plural(left, "free driver")}`,
    ])}`, [who.id, target.id, ...others.map((item) => item.row.id)], { focus });
  }
}
