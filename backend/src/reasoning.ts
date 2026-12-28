import { analyze } from "./analytics.js";
import type { FactPack } from "./facts.js";
import {
  MINUTE, active, clock, isSameDay, jobOf, list, located, named, plural, rank, STATUS, timing, titled, travel, urgency,
  type DeskHistory, type Driver, type Focus, type Insight, type InsightRequest, type Order,
} from "./insights.js";
import { predictRoadKm } from "./roadModel.js";
import { eligible, haversineKm } from "./suggest.js";

const NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const NUMBER = `(\\d[\\d,]*|${NUMBERS.join("|")})`;
const toNumber = (text: string) => (NUMBERS.includes(text) ? NUMBERS.indexOf(text) : Number(text.replaceAll(",", "")));
const numberBefore = (q: string, noun: string) => {
  const match = q.match(new RegExp(`\\b${NUMBER}\\s+(?:\\w+\\s+){0,2}?(?:${noun})`));
  return match ? toNumber(match[1]) : null;
};
const rupees = (value: number) => "₹" + Math.round(value).toLocaleString("en-IN");
const TRAFFIC = /traffic|jam|congest/i;
const BREAKDOWN = /break ?down|broke|punctur|flat t[iy]re|engine/i;

const NOT_RECORDED: [RegExp, string][] = [
  [/\bspeed(?:ing|ed)?\b|\boverspe/, "Speed limits and speeding violations are not recorded, so there is no evidence that anyone exceeded a limit. The desk stores GPS positions only."],
  [/\blicen[cs]e(?! plate)|\binsurance\b|\bpermit\b|\bdocuments? expir|\bbackground check/, "Driving licences, insurance and permits are not recorded, so I cannot tell whether any has expired. A driver's record has a name, contact, vehicle and plate."],
  [/\brating|\breview(?:s|ed)? (?:by|from)|\bsatisf|\bcustomer feedback|\bcomplain/, "Customer ratings, feedback and complaints are not recorded."],
  [/\bweather\b|\blosses\b|\bstorm\b|\bflood/, "Weather and financial losses are not recorded, so I cannot link any loss to weather."],
  [/\bsalar|\bwages?\b|\bpaid to drivers?\b|\bincentive|\bovertime\b|\bshift hours\b/, "Pay, incentives and working hours are not recorded."],
  [/\btemperature\b|\bhumidity\b/, "Package temperature is not recorded."],
];

export function reason(pack: FactPack, history: DeskHistory, request: InsightRequest, focus: Focus, now = Date.now()): Insight | null {
  const q = request.question.toLowerCase().replace(/[’]/g, "'");
  const { driver, order, zoneIds } = request;
  const zoneName = zoneIds?.map((id) => pack.zones.find((zone) => zone.id === id)?.name ?? id).join(", ") ?? "Pune";
  const inZone = (id: string | null) => !zoneIds || (id !== null && zoneIds.includes(id));
  const allOpen = pack.orders.filter((row) => row.status !== "delivered");
  const open = allOpen.filter((row) => inZone(row.zoneId));
  const waiting = open.filter((row) => row.status === "created");
  const free = pack.drivers.filter((row) => eligible(row) && !row.stale);
  const money = (row: Order) => history.details[row.id] ?? { value: 0, fare: 0, cash: false };
  const who = (id: string | null | undefined) => { const row = pack.drivers.find((d) => d.id === id); return row ? named(row) : id ?? "Unknown driver"; };
  const today = history.notes.filter((note) => isSameDay(Date.parse(note.at), now));
  const auditToday = history.audit.filter((row) => isSameDay(Date.parse(row.at), now));
  const label = (id: string | null | undefined) => { const row = pack.orders.find((item) => item.id === id); return row ? titled(row) : id ?? "Unknown order"; };
  const reply = (answer: string, ids: (string | null | undefined)[] = [], extra: Partial<Insight> = {}): Insight =>
    ({ status: "answered", answer, ids: [...new Set(ids.filter((id): id is string => Boolean(id)))].slice(0, 40), ...extra });
  const missing = (answer: string, ids: (string | null | undefined)[] = [], extra: Partial<Insight> = {}) => reply(answer, ids, { status: "unknown", ...extra });
  const hypothetical = /\bif\b|\bsuppose\b|\bassum|\bwhat happens\b|\bimagine\b/.test(q);
  const measured = (row: Order) => urgency(pack, history, row, now);

  for (const [pattern, answer] of NOT_RECORDED) {
    if (pattern.test(q)) return missing(answer, [driver?.id, order?.id], { focus: { driverId: driver?.id, orderId: order?.id } });
  }

  const analysis = !hypothetical && analyze(pack, history, request, focus, now);
  if (analysis) return analysis;

  // Follow-ups about the options from the previous answer.
  const target = pack.orders.find((row) => row.id === focus.orderId);
  const options = (focus.driverIds ?? []).map((id) => pack.drivers.find((row) => row.id === id)).filter((row): row is Driver => Boolean(row));
  if (target && options.length && !request.explicit) {
    const measure = (row: Driver) => {
      const km = predictRoadKm(row.lat, row.lng, target.pickupLat, target.pickupLng);
      const pickup = Math.max(1, Math.round((km / 22) * 60));
      return { row, km, pickup, total: pickup + target.etaMinutes };
    };
    const place = q.match(/\b(second|2nd|third|3rd|next|other|another)\b/)?.[1];
    const keep = { orderId: target.id, driverIds: focus.driverIds, orderIds: focus.orderIds };
    if (place && /\b(?:option|best|choice|one|driver|candidate|closest|nearest)\b/.test(q)) {
      const current = options.findIndex((row) => row.id === focus.driverId);
      const index = /second|2nd/.test(place) ? 1 : /third|3rd/.test(place) ? 2 : current + 1;
      const pick = options[index];
      if (!pick) return reply(`There is no further option for ${titled(target)} from that list.`, [target.id], { focus: { ...keep, driverId: focus.driverId } });
      const row = measure(pick);
      const first = measure(options[0]);
      return reply(`Option ${index + 1} for ${titled(target)} is ${named(pick)}.${list([
        `${row.km.toFixed(1)} km by road, about ${row.pickup} min to pickup`,
        `${named(first.row)} is ${first.km.toFixed(1)} km away, about ${first.pickup} min`,
        `${eligible(pick) ? "Free now" : "No longer free"}, GPS ${pick.stale ? "stale" : pick.quality}`,
      ])}`, [target.id, pick.id, first.row.id], { focus: { ...keep, driverId: pick.id } });
    }
    const chosen = options.find((row) => row.id === focus.driverId) ?? options[0];
    if (/\bwhy\b|\breason\b/.test(q) && !/\blate\b|\bcancel/.test(q)) {
      const mine = measure(chosen);
      const others = options.filter((row) => row.id !== chosen.id).map(measure);
      return reply(`I chose ${named(chosen)} for ${titled(target)} on distance, availability, GPS and deadline.${list([
        `${mine.km.toFixed(1)} km by road from the pickup, about ${mine.pickup} min`,
        `${eligible(chosen) ? "No active job" : "No longer free"}, GPS ${chosen.stale ? "stale" : chosen.quality}`,
        ...others.map((row) => `${named(row.row)}: ${row.km.toFixed(1)} km, about ${row.pickup} min`),
      ])}\nThese use current positions, so they can differ slightly from my earlier answer.`, [target.id, ...options.map((row) => row.id)], { focus: { ...keep, driverId: chosen.id } });
    }
    if (/\bimprov|\bfaster\b|\bquicker\b|\bsooner\b|\bbetter\b|\bsave (?:any )?time\b/.test(q)) {
      const mine = measure(chosen);
      const base = measure(chosen.id === options[0].id && options[1] ? options[1] : options[0]);
      const gap = base.total - mine.total;
      return reply(`${gap > 0 ? `Yes, by about ${gap} min` : gap < 0 ? `No. It would take about ${-gap} min longer` : "No, both take about the same time"}.${list([
        `${named(mine.row)}: ${mine.pickup} min to pickup, delivery around ${clock(now + mine.total * MINUTE)}`,
        `${named(base.row)}: ${base.pickup} min to pickup, delivery around ${clock(now + base.total * MINUTE)}`,
      ])}${target.late ? `\n${target.code} is already past its deadline either way.` : ""}`, [target.id, mine.row.id, base.row.id], { focus: { ...keep, driverId: chosen.id } });
    }
  }

  if (order && order.status !== "delivered" && /^(?:and )?(?:is|will|are)\b.*\b(?:late|delayed|overdue)\b/.test(q)) {
    const row = measured(order);
    return reply(`${order.late ? `Yes. ${titled(order)} is late. It has been overdue since ${clock(Date.parse(order.deadline))}` : row.slack < 0 ? `Not yet. ${titled(order)} is not late, but it is projected ${timing(row.slack)}` : `No. ${titled(order)} is not late, with ${timing(row.slack)}`}. ${order.driverId ? `${who(order.driverId)} is on it.` : "It is waiting for a driver."}`, [order.id, order.driverId], { focus: { orderId: order.id, driverId: order.driverId ?? undefined } });
  }

  // What-if scenarios.
  if (hypothetical && /\boffline\b|\bunavailable\b|\bsick\b|\blog(?:s|ged)? ?(?:off|out)\b|\bon leave\b|\bdrop out\b|\bquit\b|\bdisappear/.test(q)) {
    if (driver) {
      const job = jobOf(pack, driver.id);
      const next = job ? rank(pack, job, now, driver.id)[0] : undefined;
      return reply(job ? `${titled(job)} would be left without a working driver. ${next ? `${named(next.driver)} is the best replacement, about ${next.pickup} min away.` : "No free driver could replace them."} The desk cannot move an accepted job, so both drivers would need a call.` : `No delivery would be affected. ${named(driver)} has no active job, and ${free.filter((row) => row.id !== driver.id).length} other drivers are free.`, [driver.id, job?.id, next?.driver.id]);
    }
    if (zoneIds) {
      const lost = pack.drivers.filter((row) => inZone(row.zoneId));
      const jobs = lost.map((row) => jobOf(pack, row.id)).filter((row): row is Order => Boolean(row));
      const rest = { ...pack, drivers: pack.drivers.filter((row) => !inZone(row.zoneId)) };
      const covers = waiting.map((row) => ({ row, before: rank(pack, row, now)[0], after: rank(rest, row, now)[0] }));
      return reply(`${zoneName} would lose ${plural(lost.length, "driver")}. ${free.filter((row) => !inZone(row.zoneId)).length} free drivers elsewhere would remain for ${allOpen.filter((row) => row.status === "created").length} waiting orders.${list([
        jobs.length ? `Active jobs that would stop: ${jobs.map((row) => `${titled(row)} with ${who(row.driverId)}`).join(", ")}` : "No active job would stop",
        ...(covers.length ? covers.map((item) => `${titled(item.row)}: ${item.after ? `nearest cover ${named(item.after.driver)}, ${item.after.pickup} min to pickup${item.before ? ` instead of ${item.before.pickup}` : ""}` : "no cover available"}`) : [`No order is waiting in ${zoneName}`]),
      ])}`, [...zoneIds, ...jobs.map((row) => row.id), ...covers.map((item) => item.row.id)]);
    }
    const count = numberBefore(q, "drivers?|riders?|people") ?? 1;
    const need = allOpen.filter((row) => row.status === "created");
    const jobs = allOpen.filter(active);
    const left = Math.max(0, free.length - count);
    return reply(`${left >= need.length ? `The desk could still cover every waiting order` : `${need.length - left} waiting orders would have no driver`} if ${count} drivers went offline.${list([
      `Free drivers: ${free.length} now, ${left} if all ${count} were free drivers`,
      `Waiting orders: ${need.length}`,
      jobs.length ? `The bigger risk is losing a driver on a job: ${jobs.map((row) => `${who(row.driverId)} on ${row.code}`).join(", ")}` : "No driver is on a job, so no delivery would stop",
    ])}`, jobs.flatMap((row) => [row.id, row.driverId]));
  }
  const extra = /\bnew\b|\bmore\b|\bextra\b|\breceiv|\bgets?\b|\barriv|\bincoming\b|\bsurge/.test(q) && (hypothetical || /\bhandle\b|\bcope\b/.test(q)) ? numberBefore(q, "orders?|deliver(?:y|ies)|jobs?") : null;
  if (extra) {
    const need = allOpen.filter((row) => row.status === "created").length + extra;
    const local = free.filter((row) => inZone(row.zoneId)).length;
    const localNeed = waiting.length + extra;
    const trips = allOpen.map((row) => row.etaMinutes).sort((a, b) => a - b);
    const trip = trips[Math.floor(trips.length / 2)] ?? 10;
    return reply(`${free.length >= need ? "Yes, by number of drivers" : `No. ${need - free.length} orders would have to wait for a second round`}. Each driver takes one job at a time.${list([
      `Fleet: ${free.length} free drivers for ${need} orders, including ${need - extra} already waiting`,
      ...(zoneIds ? [`${zoneName}: ${local} free drivers for ${localNeed} orders${local < localNeed ? `, so ${localNeed - local} drivers must come from other zones` : ""}`] : []),
      `A typical trip is about ${trip} min after pickup, so drivers free up again soon after`,
    ])}\nThis counts drivers. It cannot check deadlines for orders that do not exist yet.`, zoneIds ?? []);
  }
  if (/\b(?:extend|push|relax|move|increase|add)\w*\b/.test(q) && /\bdeadlines?\b/.test(q)) {
    const minutes = Number(q.match(/(\d+)\s*min/)?.[1] ?? (/hour/.test(q) ? 60 : numberBefore(q, "min") ?? 10));
    const rows = open.map(measured);
    const saved = rows.filter((row) => row.slack < 0 && row.slack + minutes >= 0);
    const lost = rows.filter((row) => row.slack + minutes < 0);
    return reply(`${saved.length ? plural(saved.length, "more order") : "No more orders"} would become achievable with ${minutes} extra min. ${rows.filter((row) => row.slack >= 0).length} of ${rows.length} open orders are achievable already.${list([
      ...saved.map((row) => `${titled(row.order)}: becomes achievable`),
      ...lost.map((row) => `${titled(row.order)}: still ${timing(row.slack + minutes)}`),
    ])}`, [...saved, ...lost].map((row) => row.order.id));
  }
  if (/\b(?:additional|extra|more)\s+(?:drivers?|riders?|people)\b/.test(q) && /\bneed|\brequire|\beliminat|\bhire/.test(q)) {
    const short = Math.max(0, waiting.length - free.length);
    const late = waiting.map(measured).filter((row) => row.slack < 0);
    return reply(`${short ? `${short} more drivers are needed` : "None. Driver numbers are not causing the delays"}. ${free.length} drivers are free for ${plural(waiting.length, "waiting order")}.${late.length ? ` These are late because nobody has been assigned:${list(late.map((row) => `${titled(row.order)}: ${timing(row.slack)}${row.best ? `, ${named(row.best.driver)} is ${row.best.pickup} min from pickup` : ""}`))}\nExtra drivers cannot recover a deadline that has already passed.` : ""}`, late.flatMap((row) => [row.order.id, row.best?.driver.id]));
  }

  // Money.
  const financial = /\bvalue\b|\bworth\b|\bcash\b|\bfees?\b|\bfares?\b|\bcod\b|\bcollect/.test(q);
  if (financial && /\bper (?:km|kilomet)/.test(q)) {
    const rows = pack.orders.filter((row) => inZone(row.zoneId) && history.details[row.id]);
    const km = rows.reduce((sum, row) => sum + predictRoadKm(row.pickupLat, row.pickupLng, row.dropoffLat, row.dropoffLng), 0);
    const fare = rows.reduce((sum, row) => sum + money(row).fare, 0);
    if (!km) return missing("No order has both a fare and a route, so I cannot calculate this.");
    return reply(`The average delivery fee is ${rupees(fare / km)} per km: ${rupees(fare)} in fees over ${km.toFixed(1)} km for ${rows.length} orders. Distance is the estimated road distance from pickup to drop-off.`);
  }
  if (/\bcash\b|\bcod\b/.test(q) && /\bhow much\b|\btotal\b|\bcollect|\bexpect/.test(q)) {
    const rows = open.filter((row) => money(row).cash);
    const total = rows.reduce((sum, row) => sum + money(row).value + money(row).fare, 0);
    return reply(`${rupees(total)} is still to be collected from ${plural(rows.length, "cash on delivery order")}, if all are delivered today.${list(rows.map((row) => `${titled(row)}: ${rupees(money(row).value + money(row).fare)}, ${STATUS[row.status]}`))}\nEach amount is goods plus the delivery fee.`, rows.map((row) => row.id), { focus: { orderIds: rows.map((row) => row.id) } });
  }
  if (/\bfees?\b|\bfares?\b/.test(q) && /\bzones?\b|\barea\b/.test(q)) {
    const rows = pack.zones.map((zone) => { const mine = pack.orders.filter((row) => row.zoneId === zone.id); return { zone, count: mine.length, fare: mine.reduce((sum, row) => sum + money(row).fare, 0) }; }).sort((a, b) => b.fare - a.fare);
    return reply(`${rows[0].zone.name} generates the highest delivery fees, ${rupees(rows[0].fare)}.${list(rows.map((row) => `${row.zone.name}: ${rupees(row.fare)} from ${plural(row.count, "order")}`))}\nThis covers every order on the desk by pickup zone, including those not delivered yet.`, rows.map((row) => row.zone.id));
  }
  if (financial && /\btotal\b|\bsum\b|\bhow much\b|\boverall\b/.test(q)) {
    const fees = /\bfees?\b|\bfares?\b/.test(q);
    const rows = /\bdelivered\b/.test(q) && !/\bundelivered\b|\bnot delivered\b/.test(q) ? pack.orders.filter((row) => row.status === "delivered" && inZone(row.zoneId)) : open;
    const state = rows === open ? "undelivered" : "delivered";
    return reply(`${fees ? "Delivery fees" : "Goods"} on ${rows.length} ${state} orders total ${rupees(rows.reduce((sum, row) => sum + (fees ? money(row).fare : money(row).value), 0))}.${fees ? "" : ` Delivery fees of ${rupees(rows.reduce((sum, row) => sum + money(row).fare, 0))} are not included.`}`, rows.map((row) => row.id), { focus: { orderIds: rows.map((row) => row.id) } });
  }

  // Investigation.
  if (order && /\blife ?cycle\b|\btimeline\b|\bfull history\b|\bhistory of\b|\bjourney\b|\bwhat happened (?:to|with)\b|\baudit trail\b/.test(q)) {
    const steps = history.timeline.filter((row) => row.orderId === order.id);
    const words: Record<string, (row: DeskHistory["timeline"][number]) => string | null> = {
      "order.created": () => "Order created", "order.updated": () => "Order details edited", "order.eta": (row) => `ETA changed from ${row.before} to ${row.after} min after a voice note from ${who(row.driverId)}`,
      "assignment.offered": (row) => `Offered to ${who(row.driverId)}`, "assignment.accepted": (row) => `Accepted by ${who(row.driverId)}`, "assignment.rejected": (row) => `Rejected by ${who(row.driverId)}`,
      "assignment.expired": (row) => `Offer to ${who(row.driverId)} expired`, "assignment.completed": () => null,
      "order.status": (row) => (row.to === "picked_up" ? "Picked up" : row.to === "delivered" ? "Delivered" : row.to === "created" ? "Back to waiting for a driver" : null),
    };
    const lines = steps.map((row) => ({ row, text: words[row.kind]?.(row) })).filter((item) => item.text).map((item) => `${clock(Date.parse(item.row.at))}: ${item.text}`);
    if (!lines.length) return missing(`No events are recorded for ${titled(order)}. It is ${STATUS[order.status]}.`, [order.id]);
    return reply(`${titled(order)}, from creation to now:${list(lines)}\nNow: ${STATUS[order.status]}${order.driverId ? ` with ${who(order.driverId)}` : ""}. Deadline ${clock(Date.parse(order.deadline))}.`, [order.id, order.driverId], { focus: { orderId: order.id, driverId: order.driverId ?? undefined } });
  }
  if (order && /\bwhy\b|\bwho assigned\b|\bhow come\b/.test(q) && /\bassigned\b|\bgiven\b|\boffered\b|\bdriver\b/.test(q)) {
    const place = { focus: { orderId: order.id, driverId: order.driverId ?? undefined } };
    if (!order.driverId) return reply(`${titled(order)} has no driver. It is ${STATUS[order.status]}.`, [order.id], place);
    const entry = history.audit.find((row) => row.action === "assign" && row.orderId === order.id && row.driverId === order.driverId);
    const accepted = history.audit.find((row) => row.action === "accept" && row.orderId === order.id && row.driverId === order.driverId);
    const holder = pack.drivers.find((row) => row.id === order.driverId);
    return missing(`The desk does not record why a dispatcher picks a driver, so I cannot give the reason. What is recorded for ${titled(order)}:${list([
      entry ? `${entry.actor} offered it to ${who(order.driverId)} at ${clock(Date.parse(entry.at))}` : `${who(order.driverId)} holds it, with no offer in the audit log`,
      ...(accepted ? [`Accepted at ${clock(Date.parse(accepted.at))}`] : []),
      ...(located(holder) ? [`The driver is now ${predictRoadKm(holder.lat, holder.lng, order.pickupLat, order.pickupLng).toFixed(1)} km by road from the pickup`] : []),
    ])}`, [order.id, order.driverId], place);
  }
  if (/\bdispatchers?\b/.test(q) && /\bmost\b|\bassign|\bwho\b/.test(q)) {
    const counts = new Map<string, number>();
    for (const row of auditToday) if (row.action === "assign") counts.set(row.actor, (counts.get(row.actor) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1]);
    if (!top.length) return reply("No dispatcher has made an assignment today.");
    return reply(`${top[0][0]} made the most assignments today, with ${top[0][1]}.${list(top.map(([actor, count]) => `${actor}: ${count}`))}`);
  }
  if (/\btwice\b|\bmultiple (?:assignment )?attempts?\b|\bmultiple assignment|\bmore than once\b|\bduplicate|\breassigned\b|\bseveral attempts\b/.test(q) && /\bassign|\bdriver|\battempt|\boffer/.test(q) && !BREAKDOWN.test(q)) {
    const attempts = history.audit.filter((row) => row.action === "assign" || row.action === "assign_conflict");
    const byDriver = /\bdrivers?\b/.test(q) && !/\borders\b/.test(q);
    const groups = new Map<string, typeof attempts>();
    for (const row of attempts) { const key = byDriver ? row.driverId : row.orderId; if (key) groups.set(key, [...(groups.get(key) ?? []), row]); }
    const repeated = [...groups].filter(([, rows]) => rows.length > 1).sort((a, b) => b[1].length - a[1].length);
    const ended = history.audit.filter((row) => row.action === "reject" || row.action === "expiry");
    if (!repeated.length) return reply(`No ${byDriver ? "driver has been offered work" : "order has been offered"} more than once. The audit log has ${plural(attempts.length, "assignment attempt")}, and no blocked duplicate.${!byDriver && ended.length ? ` ${plural(ended.length, "offer")} ended without a delivery:${list(ended.map((row) => `${label(row.orderId)}: ${row.action === "reject" ? "rejected by" : "expired with"} ${who(row.driverId)}`))}` : ""}`, ended.flatMap((row) => [row.orderId, row.driverId]).filter((id) => id && (pack.ids.orders.includes(id) || pack.ids.drivers.includes(id))));
    return reply(`${plural(repeated.length, byDriver ? "driver" : "order")} had more than one assignment attempt:${list(repeated.slice(0, 10).map(([id, rows]) => `${byDriver ? who(id) : label(id)}: ${rows.length} attempts, ${rows.filter((row) => row.action === "assign_conflict").length} blocked as conflicts`))}`, repeated.slice(0, 10).map(([id]) => id).filter((id) => pack.ids.orders.includes(id) || pack.ids.drivers.includes(id)));
  }

  // Incidents.
  const incidentWords = /\breport|\bincident|\bvoice note|\bnotes?\b|\bbreak ?downs?\b/.test(q);
  if (incidentWords && /\bwithout\b|\bno active\b|\bnot on a job\b/.test(q)) {
    const rows = today.filter((note) => note.delayMinutes > 0 && !note.impact.length && !jobOf(pack, note.driverId));
    return reply(`${rows.length ? `Yes, ${plural(rows.length, "driver")} reported a delay with no active job now:${list(rows.map((note) => `${who(note.driverId)}, ${note.delayMinutes} min: "${note.transcript}"`))}\nNone of these changed an order.` : "No. Every driver who reported a delay today has an active job."}`, rows.map((note) => note.driverId));
  }
  if (incidentWords && /\blargest\b|\bbiggest\b|\bmost\b|\bhighest\b|\bworst\b/.test(q) && /\beta\b|\bdelay|\bincrease|\bimpact/.test(q)) {
    const changes = today.flatMap((note) => note.impact.map((row) => ({ note, row, gain: row.after - row.before }))).sort((a, b) => b.gain - a.gain);
    const longest = [...today].sort((a, b) => b.delayMinutes - a.delayMinutes)[0];
    if (changes.length) return reply(`The largest ETA increase is ${changes[0].gain} min on ${label(changes[0].row.id)}, from ${changes[0].row.before} to ${changes[0].row.after} min. ${who(changes[0].note.driverId)} reported: "${changes[0].note.transcript}"`, [changes[0].row.id, changes[0].note.driverId]);
    return reply(`No incident has changed an order's ETA today.${longest?.delayMinutes ? ` The longest delay reported is ${longest.delayMinutes} min, from ${who(longest.driverId)}: "${longest.transcript}"` : ""}`, [longest?.driverId]);
  }
  if (/\btraffic\b/.test(q) && /\bmultiple\b|\bsame (?:location|place|area|spot)\b|\bseveral\b/.test(q)) {
    const rows = today.filter((note) => TRAFFIC.test(note.transcript));
    const places = [...new Set(rows.map((note) => note.location))].map((place) => ({ place, rows: rows.filter((note) => note.location === place) })).filter((row) => row.place !== "unknown" && new Set(row.rows.map((note) => note.driverId)).size > 1);
    return reply(places.length ? `Yes:${list(places.map((row) => `${row.place}: ${row.rows.map((note) => who(note.driverId)).join(", ")}`))}` : `No. ${rows.length ? `${plural(rows.length, "traffic report")} today, and no two drivers named the same area:${list(rows.map((note) => `${who(note.driverId)}, ${note.location}: "${note.transcript}"`))}` : "No driver reported traffic today."}`, rows.map((note) => note.driverId));
  }
  if (/\blate\b/.test(q) && /\bafter\b/.test(q) && incidentWords) {
    const rows = allOpen.filter((row) => row.late).flatMap((row) => { const note = history.notes.find((item) => (item.driverId === row.driverId || item.impact.some((change) => change.id === row.id)) && item.at < row.deadline); return note ? [{ row, note }] : []; });
    const other = allOpen.filter((row) => row.late && !rows.some((item) => item.row.id === row.id));
    return reply(rows.length ? `${plural(rows.length, "order")} became late after a note from the same driver:${list(rows.map((item) => `${titled(item.row)}: "${item.note.transcript}"`))}\nThe timing matches, but it does not prove the note's delay was the cause.` : `None. No late order is linked to a voice note.${other.length ? ` The late orders are ${other.map((row) => `${row.code} (${STATUS[row.status]})`).join(" and ")}.` : ""}`, [...rows.map((item) => item.row.id), ...other.map((row) => row.id)]);
  }
  if (/\bbreak ?downs?\b|\bpunctur|\bincidents?\b/.test(q) && /\bsame driver\b|\bmultiple\b|\brepeat|\btwice\b|\bmore than one\b/.test(q)) {
    const rows = today.filter((note) => BREAKDOWN.test(note.transcript));
    const repeated = [...new Set(rows.map((note) => note.driverId))].map((id) => ({ id, count: rows.filter((note) => note.driverId === id).length })).filter((row) => row.count > 1);
    return reply(repeated.length ? `Yes:${list(repeated.map((row) => `${who(row.id)}: ${row.count} breakdown reports today`))}` : `No. ${rows.length ? `${plural(rows.length, "breakdown report")} today:${list(rows.map((note) => `${who(note.driverId)}: "${note.transcript}"`))}` : "No breakdown was reported today."}`, rows.map((note) => note.driverId));
  }

  // Space and movement.
  const gps = pack.drivers.filter((row) => located(row) && inZone(row.zoneId));
  if (/\bdrivers?\b/.test(q) && /\beach other\b|\bclosest (?:pair|together)\b|\btwo (?:closest|nearest)\b/.test(q)) {
    let best: { a: Driver; b: Driver; km: number } | undefined;
    gps.forEach((a, i) => gps.slice(i + 1).forEach((b) => { const km = haversineKm(a.lat, a.lng, b.lat, b.lng); if (!best || km < best.km) best = { a, b, km }; }));
    return best ? reply(`${named(best.a)} and ${named(best.b)} are the closest pair, ${best.km < 1 ? `${Math.round(best.km * 1000)} m` : `${best.km.toFixed(2)} km`} apart in a straight line, in ${best.a.zoneName ?? "an area outside the zones"}.`, [best.a.id, best.b.id]) : missing("Fewer than two drivers have a live position.");
  }
  if (/\bratio\b|\border[- ]to[- ]driver\b|\borders per driver\b|\bmost overloaded\b/.test(q)) {
    const rows = pack.zones.filter((zone) => inZone(zone.id)).map((zone) => ({ zone, orders: allOpen.filter((row) => row.zoneId === zone.id).length, drivers: pack.drivers.filter((row) => row.zoneId === zone.id).length })).map((row) => ({ ...row, ratio: row.drivers ? row.orders / row.drivers : row.orders ? Infinity : 0 })).sort((a, b) => b.ratio - a.ratio);
    return reply(`${rows[0].zone.name} has the highest order-to-driver ratio, ${rows[0].ratio === Infinity ? "with orders but no driver" : rows[0].ratio.toFixed(2)}.${list(rows.map((row) => `${row.zone.name}: ${row.orders} open orders, ${row.drivers} drivers`))}`, rows.map((row) => row.zone.id));
  }
  if (/\bstationary\b|\bnot mov(?:ed|ing)\b|\bhaven't moved\b|\bstanding still\b|\bparked\b|\bstuck\b/.test(q)) {
    const minutes = Number(q.match(/(\d+)\s*min/)?.[1] ?? numberBefore(q, "min") ?? 10);
    const known = gps.map((row) => ({ row, points: history.track.filter((point) => point.driverId === row.id && point.ago <= minutes) })).filter((item) => item.points.some((point) => point.ago >= Math.min(minutes, 30) * 0.7));
    if (!known.length) return missing(`There is not enough GPS history to check the last ${minutes} min.`);
    const still = known.filter((item) => item.points.every((point) => haversineKm(item.row.lat, item.row.lng, point.lat, point.lng) < 0.06));
    return reply(`${still.length ? `${plural(still.length, "driver")} stayed within 60 m for the last ${minutes} min:${list(still.slice(0, 12).map((item) => { const job = jobOf(pack, item.row.id); return `${named(item.row)} in ${item.row.zoneName ?? "no zone"}${job ? `, on ${job.code}` : ", free"}`; }))}` : `No driver has been stationary for the last ${minutes} min.`}\nChecked ${known.length} drivers with GPS samples over that time.`, still.slice(0, 12).map((item) => item.row.id));
  }
  if (/\bmoving away\b|\bwrong (?:way|direction)\b|\baway from (?:their|the|its)\b|\boff route\b/.test(q)) {
    const rows = allOpen.filter(active).flatMap((job) => {
      const holder = pack.drivers.find((row) => row.id === job.driverId);
      const before = history.track.filter((point) => point.driverId === job.driverId && point.ago >= 3 && point.ago <= 5)[0];
      if (!located(holder) || !before) return [];
      const [lat, lng, place] = job.status === "assigned" ? [job.pickupLat, job.pickupLng, "pickup"] as const : [job.dropoffLat, job.dropoffLng, "drop-off"] as const;
      const nowKm = haversineKm(holder.lat, holder.lng, lat, lng);
      return [{ job, holder, place, nowKm, change: nowKm - haversineKm(before.lat, before.lng, lat, lng), ago: before.ago }];
    });
    if (!rows.length) return missing("No driver on a job has enough GPS history to check direction.");
    const away = rows.filter((row) => row.change > 0.1);
    return reply(`${away.length ? `Yes, ${plural(away.length, "driver")} on a job ${away.length === 1 ? "is" : "are"} getting further away` : "No driver on a job is moving away"}.${list(rows.map((row) => `${named(row.holder)} on ${row.job.code}: ${row.nowKm.toFixed(1)} km from the ${row.place}, ${Math.abs(row.change) < 0.1 ? "about the same" : `${Math.abs(row.change).toFixed(1)} km ${row.change > 0 ? "further" : "closer"}`} than ${row.ago} min ago`))}\nThis is straight-line distance, so a road detour can look like moving away.`, rows.flatMap((row) => [row.holder.id, row.job.id]));
  }
  if (/\bgroup|\bbatch|\bcombin|\bsingle (?:delivery )?route\b|\bbundle|\btogether\b/.test(q) && /\borders?\b|\bdeliver/.test(q)) {
    type Point = [number, number];
    const leg = (a: Point, b: Point) => predictRoadKm(a[0], a[1], b[0], b[1]);
    const pairs = waiting.flatMap((a, i) => waiting.slice(i + 1).map((b) => {
      const [pa, da, pb, db]: Point[] = [[a.pickupLat, a.pickupLng], [a.dropoffLat, a.dropoffLng], [b.pickupLat, b.pickupLng], [b.dropoffLat, b.dropoffLng]];
      const apart = leg(pa, da) + leg(pb, db) + Math.min(leg(da, pb), leg(db, pa));
      const shared = Math.min(...[[pa, pb, da, db], [pa, pb, db, da], [pb, pa, da, db], [pb, pa, db, da]].map((path) => leg(path[0], path[1]) + leg(path[1], path[2]) + leg(path[2], path[3])));
      return { a, b, shared, saved: apart - shared, between: leg(pa, pb) };
    })).filter((row) => row.saved > 0.5 && row.between < 5).sort((x, y) => y.saved - x.saved);
    const used = new Set<string>();
    const picks = pairs.filter((row) => { if (used.has(row.a.id) || used.has(row.b.id)) return false; used.add(row.a.id); used.add(row.b.id); return true; });
    return reply(`${picks.length ? `${plural(picks.length, "pair")} of waiting orders would share a route well:${list(picks.map((row) => `${titled(row.a)} with ${titled(row.b)}: pickups ${row.between.toFixed(1)} km apart, ${row.shared.toFixed(1)} km together, saves ${row.saved.toFixed(1)} km`))}` : "No two waiting orders are close enough to save distance on one route."}\nThe desk allows one active job per driver, so grouped orders cannot be sent as one offer yet.`, picks.flatMap((row) => [row.a.id, row.b.id]));
  }
  if (/\bdrivers?\b/.test(q) && /\bcloser to\b/.test(q) && /\bdrop|\bdestination/.test(q)) {
    const rows = order ? gps.filter(eligible).map((row) => ({ row, job: order })) : allOpen.filter(active).flatMap((job) => { const row = pack.drivers.find((item) => item.id === job.driverId); return located(row) ? [{ row, job }] : []; });
    const measuredRows = rows.map((item) => ({ ...item, up: predictRoadKm(item.row.lat, item.row.lng, item.job.pickupLat, item.job.pickupLng), down: predictRoadKm(item.row.lat, item.row.lng, item.job.dropoffLat, item.job.dropoffLng) }));
    const near = measuredRows.filter((row) => row.down < row.up).sort((a, b) => a.down - b.down);
    const line = (row: typeof near[number]) => `${named(row.row)}${order ? "" : ` on ${row.job.code}`}: ${row.down.toFixed(1)} km to drop-off, ${row.up.toFixed(1)} km to pickup`;
    return reply(`${near.length} of ${measuredRows.length} ${order ? `free drivers are closer to the drop-off of ${titled(order)}` : "drivers on a job are closer to their drop-off"} than the pickup.${list((near.length ? near : order ? [] : measuredRows).slice(0, 10).map(line))}`, (near.length ? near : measuredRows).slice(0, 10).flatMap((row) => [row.row.id, row.job.id]));
  }
  if (/\bdrivers?\b/.test(q) && /\boutside\b/.test(q) && /\bzones?\b|\barea\b/.test(q)) {
    const rows = allOpen.filter(active).map((job) => ({ job, row: pack.drivers.find((item) => item.id === job.driverId) }));
    const out = rows.filter((item) => item.row && item.row.zoneId !== item.job.zoneId);
    return reply(`Drivers have no assigned home zone on this desk, so I compared each driver's position with the pickup zone of their job. ${out.length} of ${rows.length} on a job ${out.length === 1 ? "is" : "are"} outside it.${list(out.map((item) => `${named(item.row!)} is in ${item.row!.zoneName ?? "no zone"}, on ${titled(item.job)} from ${item.job.zoneName ?? "no zone"}`))}`, out.flatMap((item) => [item.row!.id, item.job.id]));
  }

  // Loose wording about the state of the desk.
  if (/\bchill|\bslack(?:ing)?\b|\bdoing nothing\b|\bsitting (?:idle|around)\b|\bidle while\b|\btwiddling\b/.test(q)) {
    const matches = waiting.map(measured).sort((a, b) => a.slack - b.slack).slice(0, 3).filter((row) => row.best);
    const here = free.filter((row) => inZone(row.zoneId));
    return reply(`${plural(here.length, "driver")} free in ${zoneName} while ${plural(waiting.length, "order")} wait for a driver.${matches.length ? ` Free drivers closest to the most urgent orders:${list(matches.map((row) => `${named(row.best!.driver)}: ${row.best!.pickup} min from ${titled(row.order)}`))}` : ""}`, matches.flatMap((row) => [row.best!.driver.id, row.order.id]));
  }
  const troubled = open.map(measured).filter((row) => row.order.late || row.slack < 0 || (row.order.status === "created" && row.slack < 30)).sort((a, b) => a.slack - b.slack);
  if (/\bwho should i (?:call|phone|contact|ring)\b|\bwho do i (?:call|contact)\b/.test(q)) {
    const onJob = troubled.filter((row) => row.order.status !== "created");
    const first = onJob[0] ?? troubled[0];
    if (!first) return reply("Nobody needs a call right now. No order is late or close to missing its deadline.");
    const person = first.order.status === "created" ? first.best?.driver : pack.drivers.find((row) => row.id === first.order.driverId);
    return reply(`${person ? `Call ${named(person)} about ${titled(first.order)}` : `Call the customer for ${titled(first.order)}`}.${list([
      `${first.order.late ? `Overdue since ${clock(Date.parse(first.order.deadline))}` : timing(first.slack)}, ${STATUS[first.order.status]}`,
      ...(person && first.order.status === "created" ? [`Best free driver, ${first.best!.pickup} min from pickup`] : []),
      ...(first.order.late ? [`Then tell the customer, ${first.order.customerName ?? "name not recorded"}, about the delay`] : []),
    ])}`, [person?.id, first.order.id], { focus: { driverId: person?.id, orderId: first.order.id } });
  }
  if (/\btrouble\b|\bgoing wrong\b|\bproblems?\b|\bissues?\b|\bwhat's wrong\b|\bat risk\b|\bon fire\b/.test(q) && !/\bdrivers? .*\bdeadline/.test(q) && !/\breassign/.test(q)) {
    const weak = open.filter(active).map((row) => pack.drivers.find((item) => item.id === row.driverId)).filter((row): row is Driver => Boolean(row && (row.stale || row.quality !== "good")));
    const wide = !/\borders?\b|\bdeliver(?:y|ies)\b/.test(q);
    const reports = wide ? today.filter((note) => note.delayMinutes > 0 && (!zoneIds || inZone(pack.drivers.find((row) => row.id === note.driverId)?.zoneId ?? null))) : [];
    const stale = wide ? pack.drivers.filter((row) => row.stale && inZone(row.zoneId)).length : 0;
    const lines = [
      ...troubled.map((row) => `${titled(row.order)}: ${row.order.late ? `overdue since ${clock(Date.parse(row.order.deadline))}` : timing(row.slack)}, ${row.order.driverId ? `with ${who(row.order.driverId)}` : "no driver"}`),
      ...weak.map((row) => `${named(row)} is on a job with ${row.stale ? "stale" : "low quality"} GPS`),
      ...reports.map((note) => `${who(note.driverId)} reported ${note.delayMinutes} min: "${note.transcript}"`),
      ...(stale ? [`${plural(stale, "driver")} with stale GPS`] : []),
      ...(wide && waiting.length ? [`${plural(waiting.length, "order")} waiting for a driver, with ${free.length} drivers free`] : []),
    ];
    return reply(lines.length ? `${plural(troubled.length, "order")} need${troubled.length === 1 ? "s" : ""} attention${wide ? ", with other issues below" : ""}:${list(lines)}` : "Nothing needs attention. No order is late or at risk.", [...troubled.flatMap((row) => [row.order.id, row.order.driverId]), ...weak.map((row) => row.id), ...reports.map((note) => note.driverId)], { focus: { orderIds: troubled.map((row) => row.order.id) } });
  }
  return null;
}

/** Combines any number of conditions on orders or drivers, optionally over the previous answer's list. */
export function select(pack: FactPack, history: DeskHistory, request: InsightRequest, focus: Focus, now = Date.now()): Insight | null {
  const q = request.question.toLowerCase();
  const { zoneIds, order } = request;
  const inZone = (id: string | null) => !zoneIds || (id !== null && zoneIds.includes(id));
  const zoneLabel = zoneIds?.length ? ` in ${zoneIds.map((id) => pack.zones.find((zone) => zone.id === id)?.name ?? id).join(", ")}` : "";
  const refers = /\b(?:these|those|them|of the(?:se|m)|that list)\b/.test(q) && Boolean(focus.orderIds?.length);
  const orderAt = refers ? 0 : q.search(/\b(?:orders?|deliver(?:y|ies)|jobs?|packages?)\b/);
  const driverAt = q.search(/\b(?:drivers?|riders?|who)\b/);
  const money = (row: Order) => history.details[row.id] ?? { value: 0, fare: 0, cash: false };

  if (driverAt >= 0 && (orderAt < 0 || driverAt < orderAt)) {
    const within = q.match(/\b(?:within|under|less than|inside)\s+(\d+(?:\.\d+)?)\s*(km|kilomet\w*|m|met\w*)\b/);
    if (within && !order) return { status: "unknown", answer: "Which order should I measure from? Give its code, for example PN-2101.", ids: [] };
    const reliable = /\b(?:reliable|good|strong|accurate|fresh)\b.{0,12}\b(?:gps|signal|location)\b/.test(q);
    const weak = /\b(?:poor|weak|bad|low|unreliable)\b.{0,12}\b(?:gps|signal|location)\b/.test(q);
    if (!within && !reliable && !weak) return null;
    const available = /\bavailable\b|\bfree\b|\bidle\b/.test(q);
    const limit = within ? Number(within[1]) / (within[2].startsWith("k") ? 1 : 1000) : Infinity;
    const base = pack.drivers.filter((row) => located(row) && inZone(row.zoneId) && (!available || eligible(row)) && (!reliable || (!row.stale && row.quality === "good")) && (!weak || row.stale || row.quality !== "good"))
      .map((row) => ({ row, km: order ? predictRoadKm(row.lat, row.lng, order.pickupLat, order.pickupLng) : 0 })).sort((a, b) => a.km - b.km || a.row.id.localeCompare(b.row.id));
    const rows = base.filter((row) => row.km <= limit);
    const kind = `${available ? "available " : ""}driver`;
    const tail = `${reliable ? " with reliable GPS" : weak ? " with weak GPS" : ""}${within ? ` within ${within[1]} km by road of the pickup for ${titled(order!)}`.replace(" km", within[2].startsWith("k") ? " km" : " m") : ""}${zoneLabel}`;
    const line = (item: typeof base[number]) => `${named(item.row)}${order ? `: ${item.km.toFixed(1)} km, about ${travel(item.row.lat, item.row.lng, order.pickupLat, order.pickupLng)} min` : `: ${item.row.zoneName ?? "outside the zones"}`}, GPS ${item.row.stale ? "stale" : item.row.quality}`;
    return {
      status: "answered",
      answer: rows.length ? `${plural(rows.length, kind)}${tail}:${list(rows.slice(0, 12).map(line))}${rows.length > 12 ? `\n${rows.length - 12} more not shown.` : ""}` : `No ${kind}${tail}.${base[0] ? ` The nearest match is ${line(base[0])}.` : ""}`,
      ids: [...(order ? [order.id] : []), ...rows.slice(0, 12).map((item) => item.row.id)],
      focus: order ? { orderId: order.id, driverId: rows[0]?.row.id, driverIds: rows.slice(0, 5).map((item) => item.row.id) } : undefined,
    };
  }
  if (orderAt < 0 || (request.explicit && order)) return null;

  const tests: { label: string; test: (row: Order) => boolean }[] = [];
  const left = (row: Order) => (Date.parse(row.deadline) - now) / MINUTE;
  const remaining = q.match(/\b(?:less than|under|within|below|fewer than)\s+(\d+)\s*(min|hour|hr)\w*/);
  const amount = q.match(/\b(more than|over|above|at least|greater than|less than|under|below|cheaper than)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)\s*(k\b)?(?!\s*(?:min|hour|hr|km|met|\d))/);
  if (/\boverdue\b|\blate\b|\bdelayed\b|\bpast (?:due|deadline)\b/.test(q)) tests.push(/\bnot (?:late|overdue|delayed)\b/.test(q) ? { label: "not late", test: (row) => !row.late } : { label: "late", test: (row) => row.late });
  if (/\bunassigned\b|\bno (?:assigned )?driver\b|\bwithout (?:a |an )?(?:assigned )?driver\b|\bwaiting\b|\bpending\b|\bnot assigned\b/.test(q)) tests.push({ label: "waiting for a driver", test: (row) => row.status === "created" });
  else if (/\bassigned\b|\bwith a driver\b/.test(q)) tests.push({ label: "assigned", test: active });
  if (/\bpicked up\b|\bin transit\b/.test(q)) tests.push({ label: "picked up", test: (row) => row.status === "picked_up" });
  if (/\bcash\b|\bcod\b/.test(q)) tests.push({ label: "cash on delivery", test: (row) => money(row).cash });
  if (/\bprepaid\b/.test(q)) tests.push({ label: "prepaid", test: (row) => !money(row).cash });
  if (remaining) { const limit = Number(remaining[1]) * (remaining[2] === "min" ? 1 : 60); tests.push({ label: `under ${limit} min to the deadline`, test: (row) => left(row) >= 0 && left(row) < limit }); }
  if (amount && (/₹|\brs\b|\binr\b|\bworth\b|\bvalue|\bcost|\bprice|\brupee/.test(q) || !remaining)) {
    const limit = Number(amount[2].replaceAll(",", "")) * (amount[3] ? 1000 : 1);
    const low = /less|under|below|cheaper/.test(amount[1]);
    tests.push({ label: `worth ${low ? "less" : "more"} than ${rupees(limit)}`, test: (row) => (low ? money(row).value < limit : money(row).value > limit) });
  }
  const top = /\b(?:highest|most|largest|biggest)\b.{0,20}\b(?:value|valuable|expensive|worth|cost)|\bcostliest\b|\bpriciest\b/.test(q);
  if (!tests.length && !top) return null;

  const pool = pack.orders.filter((row) => (refers ? focus.orderIds!.includes(row.id) : row.status !== "delivered") && inZone(row.zoneId));
  const rows = pool.filter((row) => tests.every((item) => item.test(row))).sort((a, b) => (top ? money(b).value - money(a).value : Date.parse(a.deadline) - Date.parse(b.deadline)));
  const line = (row: Order) => `${titled(row)}: ${row.late ? "overdue since" : "due"} ${clock(Date.parse(row.deadline))}, ${row.driverId ? `with ${named(pack.drivers.find((item) => item.id === row.driverId) ?? ({ id: row.driverId, name: "" } as Driver))}` : "waiting for a driver"}${history.details[row.id] ? `, goods ${rupees(money(row).value)}` : ""}`;
  const labels = tests.map((item) => item.label).join(", ");
  const ids = (list_: Order[]) => list_.flatMap((row) => [row.id, ...(row.driverId ? [row.driverId] : [])]);
  if (!rows.length) {
    // Say which condition ruled everything out, instead of a bare "none".
    const near = tests.length > 1 ? tests.map((item, i) => ({ item, rows: pool.filter((row) => tests.every((other, j) => i === j || other.test(row))) })).filter((row) => row.rows.length).sort((a, b) => a.rows.length - b.rows.length)[0] : undefined;
    return { status: "answered", answer: `No open order${zoneLabel} matches: ${labels}.${near ? ` Without "${near.item.label}", ${near.rows.length === 1 ? "one matches" : `${near.rows.length} match`}:${list(near.rows.slice(0, 5).map(line))}` : ""}`, ids: near ? ids(near.rows.slice(0, 5)) : [], focus: { orderIds: [] } };
  }
  if (top) return { status: "answered", answer: `${titled(rows[0])} has the highest value${labels ? ` among orders ${labels}` : ""}${zoneLabel}, ${rupees(money(rows[0]).value)}.${rows.length > 1 ? list(rows.slice(0, 4).map(line)) : ""}`, ids: ids(rows.slice(0, 4)), focus: { orderId: rows[0].id, driverId: rows[0].driverId ?? undefined, orderIds: rows.map((row) => row.id) } };
  return { status: "answered", answer: `${plural(rows.length, "order")}${refers ? " from that list" : ""}${zoneLabel}, ${labels}:${list(rows.slice(0, 12).map(line))}${rows.length > 12 ? `\n${rows.length - 12} more not shown.` : ""}`, ids: ids(rows.slice(0, 12)), focus: { orderIds: rows.map((row) => row.id), orderId: rows.length === 1 ? rows[0].id : undefined } };
}

/** The order meant by "the most expensive one", within the previous list when there is one. */
export function superlative(pack: FactPack, history: DeskHistory, question: string, focus: Focus): Order | undefined {
  const q = question.toLowerCase();
  const value = (row: Order) => history.details[row.id]?.value ?? 0;
  const order = /\bmost (?:expensive|valuable)\b|\bcostliest\b|\bhighest[- ]value/.test(q) ? (a: Order, b: Order) => value(b) - value(a)
    : /\bcheapest\b|\bleast (?:expensive|valuable)\b/.test(q) ? (a: Order, b: Order) => value(a) - value(b)
    : /\bmost urgent\b|\bmost overdue\b|\boldest\b/.test(q) ? (a: Order, b: Order) => Date.parse(a.deadline) - Date.parse(b.deadline) : null;
  if (!order || !/\bwho\b|\bdriver\b|\bclosest\b|\bnearest\b|\bassign\b/.test(q)) return undefined;
  const rows = pack.orders.filter((row) => (focus.orderIds?.length ? focus.orderIds.includes(row.id) : row.status === "created"));
  return rows.sort(order)[0];
}

const HINGLISH: [RegExp, string][] = [
  [/\blate hone (?:wale|wali|wala)\b/g, "likely to be late"], [/\bsabse (?:paas|kareeb|nazdeek)\b/g, "nearest"], [/\bkya (?:chal|ho) raha\b/g, "what is happening"],
  [/\bkau?n\s?s[eai]\b|\bkonse\b/g, "which"], [/\bkaun\b|\bkon\b/g, "who"], [/\bkitn[eai]\b/g, "how many"], [/\bkahan?\b|\bkidhar\b/g, "where is"], [/\bkab\b/g, "when"], [/\bkyu?n?\b/g, "why"], [/\bkya\b/g, "what"],
  [/\bme(?:i)?n\b/g, "in"], [/\bkhaa?li\b/g, "free"], [/\bder\b/g, "late"], [/\baaj\b/g, "today"], [/\bdikhao\b|\bbatao\b/g, "show"], [/\bpahunche?g[aei]\b/g, "arrive"], [/\bsabhi\b|\bsaare\b/g, "all"], [/\bbina\b/g, "without"],
  [/\bko (?:do|de do)\b/g, "assign"], [/\bha(?:i|in)\b|\bhain?\b|\bka\b|\bki\b|\bke\b/g, " "],
  [/ड्राइवर/g, "driver"], [/ऑर्डर/g, "orders"], [/कितने/g, "how many"], [/कौन ?से/g, "which"], [/कौन/g, "who"], [/कहाँ|कहां/g, "where is"], [/फ्री|खाली/g, "free"], [/लेट|देर/g, "late"], [/में/g, "in"], [/हैं|है/g, " "],
];

/** Common Hindi words written in either script, rewritten so the same rules apply. */
export function toEnglish(question: string) {
  const markers = /\b(?:mein|kitn[eai]|kau?n|konse|kahan?|kab|kyu?n|hain?|hai|batao|dikhao|khaa?li|sabse)\b|[\u0900-\u097f]/i;
  if (!markers.test(question)) return question;
  return HINGLISH.reduce((text, [pattern, word]) => text.replace(pattern, word), question.toLowerCase()).replace(/\s+/g, " ").trim();
}
