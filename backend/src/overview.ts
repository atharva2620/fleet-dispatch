import type { FactPack } from "./facts.js";
import type { DeskHistory, Insight, Order } from "./insights.js";

const STATUS: Record<string, string> = { created: "waiting for a driver", assigned: "assigned", picked_up: "on the way", delivered: "delivered" };
const GENERIC = new Set(`a about active activity all am an and any anything are area areas as assigned at available been board brief busy by can check common completed contain containing could count current currently customer customers
  data day deliver delivered deliveries delivery details did display do does done driver drivers each entire ever every everything exist fetch find fleet for from full get give going goes good go got had happened has have hello help hey hi history how i idle if in info information
  inside involving is it item items job jobs just kind know last late latest let like list live log look looking many matching me mention merchant merchants much my name names need no not now number of offline ok okay on one oldest open or order orders our out overall overview package packages parcel
  parcels pending people please possible present pune quick quickly record recent recently records regarding related report restaurant restaurants rider riders right see shop shops show so some something staff stat stats status store stores such summary system tell than thanks that the their them there these they thing things
  this those till to today todays total totals track type under up update updates us vehicle vehicles view want was we were what whats when where which who whole whose why will with working would yesterday yet you your zone zones`.split(/\s+/));
const terms = (text: string) => text.toLowerCase().replace(/['’]s\b/g, "").match(/[a-z0-9]+/g) ?? [];
const root = (word: string) => (word.length > 3 ? word.replace(/(?:ies|es|s)$/, (end) => (end === "ies" ? "y" : "")) : word);
const same = (a: string, b: string) => root(a) === root(b) || (a.length >= 4 && b.startsWith(a)) || a.replace(/e?s$/, "") === b.replace(/e?s$/, "");
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
// Everyday words for goods that are listed under more specific names.
const ALSO: Record<string, string[]> = { medicine: ["pharmacy", "tablets"], medical: ["pharmacy", "clinic", "lab"], food: ["tiffin", "lunch", "coffee", "cake", "grocery"], electronics: ["laptop", "phone"], document: ["documents"], hospital: ["lab", "sancheti"] };
const day = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Answers broad or loosely worded questions from their subject. `anything` also accepts questions with no known subject. */
export function overview(pack: FactPack, history: DeskHistory, question: string, zoneIds?: string[], anything = false, now = Date.now()): Insight | null {
  const q = question.toLowerCase();
  const within = (id: string | null) => !zoneIds || (id !== null && zoneIds.includes(id));
  const drivers = pack.drivers.filter((row) => within(row.zoneId));
  const orders = pack.orders.filter((row) => within(row.zoneId));
  const open = orders.filter((row) => row.status !== "delivered");
  const late = open.filter((row) => row.late);
  const free = drivers.filter((row) => !row.busy && !row.paused);
  const reply = (answer: string, rows: { id: string }[] = [], focus?: Insight["focus"], status: Insight["status"] = "answered"): Insight =>
    ({ status, answer, ids: [...new Set(rows.map((row) => row.id))], focus });
  const line = (row: Order) => {
    const driver = pack.drivers.find((item) => item.id === row.driverId);
    return `- ${row.code} ${row.title}: ${STATUS[row.status] ?? row.status}${row.late && row.status !== "delivered" ? ", late" : ""}${driver ? `, ${driver.name} ${driver.id}` : ""}`;
  };
  const list = (intro: string, rows: Order[]) =>
    reply(`${intro}\n${rows.slice(0, 8).map(line).join("\n")}${rows.length > 8 ? `\nAnd ${rows.length - 8} more in Orders.` : ""}`, rows.slice(0, 8), { orderIds: rows.map((row) => row.id), orderId: rows.length === 1 ? rows[0].id : undefined });
  const driverTotals = () => `${plural(drivers.length, "driver")} in total: ${free.length} free, ${drivers.filter((row) => row.busy).length} on a job, ${drivers.filter((row) => row.paused && !row.busy).length} on a break. ${plural(drivers.filter((row) => row.stale).length, "stale GPS signal")}.`;
  const orderTotals = () => `${plural(orders.length, "order")} in total: ${Object.entries(STATUS).map(([key, label]) => `${orders.filter((row) => row.status === key).length} ${label}`).join(", ")}. ${late.length} late.`;

  if (/^\s*(?:hi|hello|hey|namaste|good (?:morning|afternoon|evening))\b[\s!.]*$/.test(q) || /\b(?:what can you|how can you|help me$|^help\b)/.test(q))
    return reply(`I answer from the live Pune desk. ${driverTotals()} ${orderTotals()}\nAsk about any order, driver, zone, deadline, voice note or today's activity. I can also prepare an assignment for you to confirm.`);
  if (/^\s*(?:thanks?|thank you|ok(?:ay)?|great|cool|nice)\b[\s!.]*$/.test(q)) return reply(`You're welcome. ${plural(late.length, "order")} late and ${plural(open.filter((row) => row.status === "created").length, "order")} waiting for a driver.`);

  const zoneTerms = new Set(pack.zones.flatMap((zone) => terms(zone.name)).concat("north", "south", "east", "west", "central"));
  const content = terms(q).filter((word) => word.length >= 3 && !GENERIC.has(word) && !zoneTerms.has(word));
  if (content.length) {
    const scored = orders.map((row) => {
      const text = terms([row.code, row.title, row.merchant, row.customerName, row.pickupLabel, row.dropoffLabel].filter(Boolean).join(" "));
      return { row, hits: content.filter((word) => [word, ...(ALSO[root(word)] ?? [])].some((term) => text.some((item) => same(term, item)))).length };
    }).filter((item) => item.hits).sort((a, b) => b.hits - a.hits);
    const best = scored.filter((item) => item.hits === scored[0].hits).map((item) => item.row);
    if (best.length) return list(`${plural(best.length, "matching order")}:`, best);
    const people = drivers.filter((row) => terms(row.name).some((part) => content.includes(part)));
    if (people.length) return reply(`${plural(people.length, "matching driver")}:\n${people.map((row) => `- ${row.name} ${row.id}: ${row.busy ? "on a job" : row.paused ? "on a break" : "free"}${row.zoneName ? `, ${row.zoneName}` : ""}`).join("\n")}`, people, { driverIds: people.map((row) => row.id) });
  }

  if (/\bhistor|\bactivity\b|\b(?:today|yesterday)\b|\bso far\b|\bhappened\b|\brecent/.test(q)) {
    const target = /\byesterday\b/.test(q) ? day(now - 86_400_000) : day(now);
    const on = (iso: string) => day(Date.parse(iso)) === target;
    const delivered = history.delivered.filter((row) => on(row.deliveredAt));
    const audit = history.audit.filter((row) => on(row.at));
    const count = (action: RegExp) => audit.filter((row) => action.test(row.action)).length;
    const notes = history.notes.filter((row) => on(row.at));
    const onTime = delivered.filter((row) => Date.parse(row.deliveredAt) <= Date.parse(row.deadline)).length;
    return reply([
      `${/\byesterday\b/.test(q) ? "Yesterday" : "Today so far"}:`,
      `- Orders created: ${history.created.filter((row) => on(row.at)).length}`,
      `- Delivered: ${delivered.length}${delivered.length ? `, ${onTime} on time (${delivered.slice(0, 5).map((row) => row.code).join(", ")}${delivered.length > 5 ? " and more" : ""})` : ""}`,
      `- Offers sent: ${count(/^assign$/)}, accepted: ${count(/^accept/)}, rejected: ${count(/^reject/)}, expired: ${count(/^expir/)}`,
      `- Driver reports: ${notes.length}, adding ${notes.reduce((sum, row) => sum + row.delayMinutes, 0)} minutes of delay`,
      ...(target === day(now) ? [`- Right now: ${open.length} open, ${late.length} late`] : []),
    ].join("\n"), delivered.slice(0, 5));
  }
  if (/\b(?:zones?|areas?|regions?)\b/.test(q) && !zoneIds)
    return reply(`${plural(pack.zones.length, "zone")}:\n${pack.zones.map((zone) => `- ${zone.name}: ${plural(pack.drivers.filter((row) => row.zoneId === zone.id).length, "driver")}, ${plural(pack.orders.filter((row) => row.zoneId === zone.id && row.status !== "delivered").length, "open order")}`).join("\n")}`, pack.zones);
  for (const [pattern, field, noun] of [[/\bcustomers?\b|\bclients?\b/, "customerName", "customer"], [/\bmerchants?\b|\bshops?\b|\bstores?\b|\brestaurants?\b/, "merchant", "merchant"]] as const) {
    if (!pattern.test(q)) continue;
    const names = [...new Set(open.map((row) => row[field]).filter(Boolean))];
    return reply(`${plural(names.length, noun)} with open orders:\n${open.filter((row) => row[field]).slice(0, 10).map((row) => `- ${row[field]}: ${row.code} ${row.title}`).join("\n")}`, open.slice(0, 10));
  }
  if (/\boffline\b/.test(q)) {
    const lost = drivers.filter((row) => row.stale);
    return reply(lost.length ? `${plural(lost.length, "driver")} with no recent GPS update: ${lost.slice(0, 10).map((row) => `${row.name} ${row.id}`).join(", ")}.` : "No driver is offline. Every driver has a recent GPS update.", lost.slice(0, 10));
  }
  if (/\boldest\b/.test(q) && open.length) return list("Open orders, earliest deadline first:", [...open].sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline)));
  if (/\b(?:drivers?|riders?|staff|people|fleet|vehicles?)\b/.test(q) && !content.length) {
    const named = /\b(?:list|names?|all|who|show)\b/.test(q) ? `\n${drivers.slice(0, 12).map((row) => `- ${row.name} ${row.id}: ${row.busy ? "on a job" : row.paused ? "on a break" : "free"}`).join("\n")}${drivers.length > 12 ? `\nAnd ${drivers.length - 12} more on the Dashboard.` : ""}` : "";
    return reply(driverTotals() + named, named ? drivers.slice(0, 12) : []);
  }
  if (/\b(?:orders?|deliver(?:y|ies)|jobs?|parcels?|packages?|items?)\b/.test(q)) {
    if (content.length) return reply(`No order on the desk mentions "${content.slice(0, 3).join(" ")}". ${orderTotals()}`, [], undefined, "unknown");
    return open.length && !/\b(?:how many|total|count|number)\b/.test(q) ? list(orderTotals(), [...open].sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline))) : reply(orderTotals());
  }
  if (!anything) return null;
  return reply(`${content.length ? `Nothing on the desk mentions "${content.slice(0, 3).join(" ")}".` : "Here is the desk right now."} ${driverTotals()} ${orderTotals()}`, [], undefined, content.length ? "unknown" : "answered");
}
