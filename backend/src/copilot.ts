import { overview } from "./overview.js";
import { classify, closestTopic } from "./intent.js";
import { assertCitedIds, citedIds, type FactPack } from "./facts.js";
import { EMPTY_HISTORY, insight, liveEta, type DeskHistory, type Focus, type Offer } from "./insights.js";
import { reason, select, superlative, toEnglish } from "./reasoning.js";

export type CopilotAnswer = {
  status: "answered" | "unknown" | "timeout";
  source: "local-rules" | "model";
  answer: string;
  citedIds: string[];
  timeoutMs: number;
  focus?: Focus;
  offers?: Offer[];
  /** The wording was not recognized, as opposed to the data being absent. */
  unmatched?: boolean;
};

const DEFAULT_TIMEOUT_MS = 8000;

export function copilotTimeoutMs() {
  const raw = Number(process.env.COPILOT_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
}

export function copilotApiKey() {
  return (
    process.env.COPILOT_API_KEY ||
    process.env.GROQ_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ""
  ).trim();
}

type ZoneScope = {
  label: string;
  ids: string[];
  named: boolean;
};

function zoneFromQuestion(pack: FactPack, question: string) {
  const q = question.toLowerCase();
  const byId = pack.zones.find((zone) => q.includes(zone.id.toLowerCase()));
  if (byId) return byId;
  return pack.zones.find((zone) => q.includes(zone.name.toLowerCase())) ?? null;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function compassFromQuestion(question: string) {
  const match = question.match(/\b(north|south|east|west|central)\s+zone\b/i);
  return match ? match[1].toLowerCase() : null;
}

function zonesForCompass(pack: FactPack, compass: string) {
  const located = pack.zones.filter((zone) => Number.isFinite(zone.lat) && Number.isFinite(zone.lng));
  if (!located.length) return [];
  if (compass === "central") {
    const meanLat = located.reduce((sum, zone) => sum + zone.lat, 0) / located.length;
    const meanLng = located.reduce((sum, zone) => sum + zone.lng, 0) / located.length;
    const ranked = [...located].sort((a, b) => Math.hypot(a.lat - meanLat, a.lng - meanLng) - Math.hypot(b.lat - meanLat, b.lng - meanLng));
    return ranked.slice(0, 1);
  }
  const midLat = median(located.map((zone) => zone.lat));
  const midLng = median(located.map((zone) => zone.lng));
  if (compass === "north") return located.filter((zone) => zone.lat > midLat);
  if (compass === "south") return located.filter((zone) => zone.lat < midLat);
  if (compass === "east") return located.filter((zone) => zone.lng > midLng);
  if (compass === "west") return located.filter((zone) => zone.lng < midLng);
  return [];
}

function scopeFromQuestion(pack: FactPack, question: string): ZoneScope | null {
  const named = zoneFromQuestion(pack, question);
  if (named) return { label: named.name, ids: [named.id], named: true };
  const compass = compassFromQuestion(question);
  if (!compass) return null;
  const zones = zonesForCompass(pack, compass);
  if (!zones.length) return null;
  const side = compass[0].toUpperCase() + compass.slice(1);
  return {
    label: `${side} Zone (${zones.map((zone) => zone.id).join(", ")})`,
    ids: zones.map((zone) => zone.id),
    named: false,
  };
}

function inScope(zoneId: string | null | undefined, scope: ZoneScope | null) {
  return !scope || (zoneId != null && scope.ids.includes(zoneId));
}

function mentionedUnknownZone(pack: FactPack, question: string) {
  if (compassFromQuestion(question) && !scopeFromQuestion(pack, question)) return [question];
  const cited = citedIds(question).filter((id) => id.startsWith("zone-"));
  const allowed = new Set(pack.ids.zones.map((id) => id.toLowerCase()));
  return cited.filter((id) => !allowed.has(id));
}

function liveZoneNames(pack: FactPack) {
  return pack.zones.map((zone) => zone.name).join(", ");
}

function cannotAnswer(pack: FactPack, timeoutMs: number, reason: string, citedIds: string[] = []): CopilotAnswer {
  return {
    status: "unknown",
    source: "local-rules",
    answer: `${reason} Live zones: ${liveZoneNames(pack)}. You can ask about one order or driver, priorities, best driver, forecasts, today's history, voice notes, or to prepare an assignment.`,
    citedIds,
    timeoutMs,
  };
}

const ORDER_STOP = new Set([
  "which","driver","drivers","running","run","the","order","orders","is","a","an","for","of","on","who","what","where","currently","now","delivery","job","jobs","and","to","from","with","that","this","please","show","list","name","names",
  "tell","about","doing","happen","happening","status","going","will","miss","their","deadline","late","free","available","idle","assigned","busy","waiting","unassigned","stale","signal","gps","summary","board","right","how","many","open","need","needs","attention","without","pickup","drop","destination","customer","merchant","title","zone","north","south","east","west","central","pune","desk","shift","overview","are","was","were","can","could","should","any","all","there","here","into","onto","near","around","within","missed","arrive","window","enroute","route","transit","road","trip","active",
  "much","eta","deliver","when","details","detail","long","time","reserved","working","delivered","pending","signals","everyone","more","date","delays","delay","pickups","old",
]);

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function stem(word: string) {
  return word.endsWith("s") && word.length > 3 ? word.slice(0, -1) : word;
}

function orderHaystack(order: FactPack["orders"][number]) {
  return [order.code, order.title, order.merchant, order.customerName, order.pickupLabel, order.dropoffLabel, order.zoneName]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function tokenHits(haystack: string, token: string) {
  const needle = stem(token);
  return words(haystack).some((word) => word === token || stem(word) === needle || (token.length >= 4 && word.startsWith(token) && word.length - token.length <= 2));
}

function zoneWords(pack: FactPack) {
  return new Set(pack.zones.flatMap((zone) => words(zone.name).concat(words(zone.id))));
}

function ordersFromQuestion(pack: FactPack, question: string) {
  const ignored = new Set([...ORDER_STOP, ...zoneWords(pack)]);
  const tokens = words(question).filter((word) => word.length >= 3 && !ignored.has(word));
  if (!tokens.length) return [];
  const ranked = pack.orders
    .map((order) => {
      const haystack = orderHaystack(order);
      const hits = tokens.filter((token) => tokenHits(haystack, token));
      return { order, hits: hits.length, distinctive: hits.some((token) => token.length >= 4) };
    })
    .filter((row) => row.hits > 0 && row.distinctive)
    .sort((a, b) => b.hits - a.hits || a.order.code.localeCompare(b.order.code));
  if (!ranked.length) return [];
  return ranked.filter((row) => row.hits === ranked[0].hits).map((row) => row.order);
}

function driverFromName(pack: FactPack, question: string) {
  const q = question.toLowerCase();
  const full = pack.drivers.filter((driver) => driver.name && q.includes(driver.name.toLowerCase()));
  if (full.length === 1) return full[0];
  if (full.length > 1) return full.sort((a, b) => b.name.length - a.name.length)[0];
  const tokens = words(question).filter((word) => word.length >= 4 && !ORDER_STOP.has(word));
  const hits = pack.drivers.filter((driver) => words(driver.name || "").some((part) => tokens.includes(part)));
  return hits.length === 1 ? hits[0] : null;
}

function placeName(question: string) {
  const match = question.match(/\b(?:in|near|around|within)\s+(?:the\s+)?([a-z]+)/i);
  return match ? match[1].toLowerCase() : null;
}

function unknownPlace(pack: FactPack, question: string, scope: ZoneScope | null) {
  if (scope || compassFromQuestion(question)) return false;
  const place = placeName(question);
  if (!place || ["pune", "transit", "desk", "board", "shift"].includes(place)) return false;
  return !pack.zones.some((zone) => zone.name.toLowerCase() === place || zone.id.toLowerCase() === `zone-${place}` || words(zone.name).includes(place));
}

function clockIst(iso: string) {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Date(time).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) + " IST";
}

function driverAnswer(pack: FactPack, driver: FactPack["drivers"][number], timeoutMs: number, question = ""): CopilotAnswer {
  const place = driver.zoneId ? `${driver.zoneId} (${driver.zoneName})` : "outside the six Pune zones";
  const job = pack.orders.find((order) => order.driverId === driver.id && order.status !== "delivered");
  const label = driver.name ? `${driver.name} ${driver.id}` : driver.id;
  const q = question.toLowerCase();
  let answer: string;
  if (job && /\b(?:eta|how long|how much|when|deliver|details?)\b/.test(q)) {
    const drop = job.dropoffLabel || "the drop-off";
    answer = `${label} is on ${job.code} ${job.title}, status ${job.status}${job.late ? ", late" : ""}. ETA ${job.etaMinutes} min to ${drop}. Deadline ${clockIst(job.deadline)}.`;
  } else if (job) {
    answer = `${label} is in ${place}, on ${job.id} ${job.code} ${job.title}, status ${job.status}. ETA ${job.etaMinutes} min. Signal is ${driver.stale ? "stale" : driver.quality}.`;
  } else {
    answer = `${label} is in ${place}, ${driver.paused ? "on a break" : driver.busy ? "reserved" : driver.stale ? "location outdated" : "free for a new job"}. Signal is ${driver.stale ? "stale" : driver.quality}.`;
  }
  assertCitedIds(pack, `${answer} ${driver.id}${job ? " " + job.id : ""}`);
  return { status: "answered", source: "local-rules", answer, citedIds: [driver.id, ...(job ? [job.id] : [])], timeoutMs };
}

function asksBoard(q: string) {
  return /\b(?:board summary|on the (?:pune )?board|the pune board|what is on the board|summarize|desk summary)\b|\bright now\b|\bhow many (?:open )?orders\b|\bhow many (?:free|available|idle) drivers\b|\bopen orders\b|\bwhat(?:'s| is) happening\b/.test(q);
}

function asksEnroute(q: string) {
  return /\ben[\s-]?route\b|\bon the way\b|\bon the road\b|\bin transit\b|\bon a trip\b|\bpicked up\b|\bdelivering\b/.test(q);
}

function orderAnswer(pack: FactPack, order: FactPack["orders"][number], timeoutMs: number, question = ""): CopilotAnswer {
  const driver = order.driverId ? pack.drivers.find((row) => row.id === order.driverId) : null;
  const who = driver ? `${driver.name ? driver.name + " " : ""}${driver.id}` : null;
  const q = question.toLowerCase();
  const going = order.dropoffLabel || "the drop-off";
  const pickup = order.pickupLabel || "the pickup";
  let answer: string;
  if (/\bwhere\b|\bgoing\b|\bdrop|\bdestination\b/.test(q)) {
    answer = `${order.code} ${order.title} is going from ${pickup} to ${going}. Status ${order.status}${who ? ", driver " + who : ", waiting for a driver"}.`;
  } else if (/\bpickup\b|\bfrom\b/.test(q) && !/\bwho\b|\bdriver\b|\brunning\b/.test(q)) {
    answer = `${order.code} ${order.title} is picked up from ${pickup}. Drop is ${going}. Status ${order.status}${who ? ", driver " + who : ", waiting for a driver"}.`;
  } else if (/\blate\b/.test(q)) {
    answer = order.late
      ? `${order.code} ${order.title} is late. ${who ? who + " is on it." : "It is waiting for a driver."}`
      : `${order.code} ${order.title} is not late. Status ${order.status}${who ? ", driver " + who : ", waiting for a driver"}.`;
  } else if (/\bstatus\b|\beta\b|\bdeadline\b|\bhow long\b|\bhow much\b|\bwhen\b|\bdeliver/.test(q)) {
    answer = `${order.code} ${order.title} is ${order.status}${order.late ? " and late" : ""}. ${who ? who + " is on it." : "It is waiting for a driver."} ETA ${order.etaMinutes} min. Pickup ${pickup}, drop ${going}. Deadline ${clockIst(order.deadline)}.`;
  } else if (who) {
    answer = `${who} is running ${order.code} ${order.title}, status ${order.status}. Pickup ${pickup}, drop ${going}.`;
  } else {
    answer = `No driver is running ${order.code} ${order.title}. It is ${order.status === "created" ? "waiting for a driver" : order.status}. Pickup ${pickup}, drop ${going}.`;
  }
  assertCitedIds(pack, `${answer} ${order.id}${order.driverId ? " " + order.driverId : ""}`);
  return {
    status: "answered",
    source: "local-rules",
    answer,
    citedIds: [order.id, ...(order.driverId ? [order.driverId] : [])],
    timeoutMs,
  };
}

function zoneAnswer(pack: FactPack, scope: ZoneScope, timeoutMs: number): CopilotAnswer {
  const open = pack.orders.filter((order) => order.status !== "delivered" && inScope(order.zoneId, scope));
  const late = open.filter((order) => order.late);
  const drivers = pack.drivers.filter((driver) => inScope(driver.zoneId, scope));
  const free = drivers.filter((driver) => !driver.paused && !driver.busy && !driver.stale);
  const assigned = open.filter((order) => order.driverId);
  const answer = `${scope.label} has ${drivers.length} drivers, ${free.length} free, ${assigned.length} assigned open orders, ${open.length} open orders, and ${late.length} late.`;
  return { status: "answered", source: "local-rules", answer, citedIds: scope.ids, timeoutMs };
}

function willMissDeadline(order: FactPack["orders"][number], now: number) {
  if (!order.deadline) return null;
  const deadline = Date.parse(order.deadline);
  if (Number.isNaN(deadline)) return null;
  if (order.status === "delivered") return false;
  if (order.late) return true;
  return now + order.etaMinutes * 60_000 > deadline;
}

export function localRulesAnswer(pack: FactPack, question: string): CopilotAnswer {
  const timeoutMs = copilotTimeoutMs();
  const unknownZones = mentionedUnknownZone(pack, question);
  if (unknownZones.length) {
    return cannotAnswer(pack, timeoutMs, "That place is not a zone on the live Pune board.");
  }

  const q = question.toLowerCase();
  const code=q.match(/\bpn-\d+\b/i)?.[0];
  if(code){
    const row=pack.orders.find(o=>o.code.toLowerCase()===code);
    if(!row)return cannotAnswer(pack, timeoutMs, `${code.toUpperCase()} is not an open or recorded order on the live board.`);
    return orderAnswer(pack, row, timeoutMs, question);
  }
  const asksDeadline = /deadline|miss/.test(q) || (/\blate\b/.test(q) && /driver/.test(q));
  const scope = scopeFromQuestion(pack, question);
  const namedId = question.match(/\bdrv-\d{3}\b/i)?.[0]?.toLowerCase() ?? null;
  const namedByName = driverFromName(pack, question);
  const namedDriver = namedId ?? namedByName?.id ?? null;
  const namedOrders = ordersFromQuestion(pack, question);
  const orderTokens = new Set(namedOrders.flatMap((order) => words([order.title, order.merchant, order.customerName, order.pickupLabel, order.dropoffLabel].filter(Boolean).join(" "))));
  const driverParts = new Set(words(namedByName?.name || ""));
  const extraOrderHit = [...orderTokens].some((token) => token.length >= 4 && !driverParts.has(token) && words(question).includes(token));
  const preferDriver = Boolean(namedId || (namedByName && !extraOrderHit));

  if (namedDriver && (preferDriver || !namedOrders.length)) {
    const driver = pack.drivers.find((row) => row.id === namedDriver);
    if (!driver) {
      return cannotAnswer(pack, timeoutMs, `${namedDriver} is not a driver on the live board.`);
    }
    return driverAnswer(pack, driver, timeoutMs, question);
  }

  if (namedOrders.length === 1) {
    return orderAnswer(pack, namedOrders[0], timeoutMs, question);
  }
  if (namedOrders.length > 1) {
    const answer = `Matching live orders: ${namedOrders.slice(0, 6).map((order) => `${order.code} ${order.title}${order.driverId ? " with " + order.driverId : ", waiting for a driver"}`).join("; ")}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: namedOrders.slice(0, 6).flatMap((order) => [order.id, ...(order.driverId ? [order.driverId] : [])]), timeoutMs };
  }

  if (namedDriver) {
    const driver = pack.drivers.find((row) => row.id === namedDriver);
    if (!driver) {
      return cannotAnswer(pack, timeoutMs, `${namedDriver} is not a driver on the live board.`);
    }
    return driverAnswer(pack, driver, timeoutMs, question);
  }

  if (unknownPlace(pack, question, scope)) {
    return cannotAnswer(pack, timeoutMs, "That place is not a zone on the live Pune board.");
  }

  if (/\blate\b|\bdelayed?\b|\bdelays\b|overdue|needs attention/.test(q) && !/driver/.test(q)) {
    const late = pack.orders.filter((order) => order.late && order.status !== "delivered" && inScope(order.zoneId, scope));
    const answer = late.length
      ? `Late orders in ${scope?.label??"Pune"}: ${late
          .slice(0, 8)
          .map((order) => {
            const where = order.zoneId ? ` in ${order.zoneId}` : "";
            const who = order.driverId ? ` with ${order.driverId}` : ", waiting for a driver";
            return `${order.code} ${order.title}${where}${who}`;
          })
          .join("; ")}.`
      : "No open order is late in "+(scope?.label??"Pune")+".";
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (/\bfree\b|available|idle/.test(q)) {
    const pool = pack.drivers.filter((driver) => !driver.paused && !driver.busy && !driver.stale && inScope(driver.zoneId, scope));
    const place = scope ? scope.label : "the Pune desk";
    const sample = pool.slice(0, 8).map((driver) => driver.id);
    const answer = pool.length
      ? `${pool.length} free drivers in ${place}: ${sample.join(", ")}${pool.length > sample.length ? ", and more" : ""}.`
      : `No free driver is in ${place}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (asksEnroute(q) || /\bon trip\b|\brunning deliveries\b|\bpending pickups?\b/.test(q)) {
    const moving = pack.orders.filter((order) => (/\bpending pickups?\b/.test(q) ? order.status === "assigned" : order.status === "picked_up") && order.driverId && (inScope(order.zoneId, scope) || inScope(pack.drivers.find((driver) => driver.id === order.driverId)?.zoneId, scope)));
    const place = scope ? scope.label : "the Pune desk";
    const rows = moving.slice(0, 12).map((order) => {
      const driver = pack.drivers.find((row) => row.id === order.driverId);
      const who = driver ? `${driver.name} ${driver.id}` : order.driverId;
      const zone = driver?.zoneName ? ` in ${driver.zoneName}` : "";
      return `${who} on ${order.code} ${order.title}${zone}, ETA ${order.etaMinutes} min`;
    });
    const label = /\bpending pickups?\b/.test(q) ? "Drivers waiting to pick up" : "Drivers en route";
    const answer = moving.length
      ? `${label} in ${place}: ${rows.join("; ")}${moving.length > rows.length ? "; and more" : ""}.`
      : `No driver is ${/\bpending pickups?\b/.test(q) ? "waiting to pick up" : "en route"} in ${place}.`;
    assertCitedIds(pack, `${answer} ${moving.slice(0, 12).flatMap((order) => [order.id, order.driverId]).join(" ")}`);
    return {
      status: "answered",
      source: "local-rules",
      answer,
      citedIds: moving.slice(0, 12).flatMap((order) => [order.id, ...(order.driverId ? [order.driverId] : [])]),
      timeoutMs,
    };
  }

  if (/\bwaiting\b|\bunassigned\b|\bwithout (?:a )?driver\b|\bneed(?:s)? a driver\b|\bunallocated\b|\bpending\b/.test(q) && !asksDeadline) {
    const waiting = pack.orders.filter((order) => order.status === "created" && inScope(order.zoneId, scope));
    const place = scope ? scope.label : "the Pune desk";
    const shown = waiting.slice(0, 8);
    const answer = waiting.length
      ? `${waiting.length} unassigned orders in ${place}: ${shown.map((order) => `${order.code} ${order.title}`).join("; ")}${waiting.length > shown.length ? "; and more" : ""}.`
      : `No order is waiting for a driver in ${place}.`;
    assertCitedIds(pack, `${answer} ${shown.map((order) => order.id).join(" ")}`);
    return { status: "answered", source: "local-rules", answer, citedIds: shown.map((order) => order.id), timeoutMs };
  }

  if (/\b(?:busy|working|reserved|on a job|active jobs?)\b/.test(q) && !asksDeadline && !/\bfree\b|available|idle/.test(q)) {
    const active = pack.orders.filter((order) => (order.status === "assigned" || order.status === "picked_up") && order.driverId && (inScope(order.zoneId, scope) || inScope(pack.drivers.find((driver) => driver.id === order.driverId)?.zoneId, scope)));
    const place = scope ? scope.label : "the Pune desk";
    const rows = active.slice(0, 12).map((order) => {
      const driver = pack.drivers.find((row) => row.id === order.driverId);
      return `${driver?.name ?? ""} ${order.driverId} on ${order.code} ${order.title}, ${order.status}, ETA ${order.etaMinutes} min`.trim();
    });
    const answer = active.length
      ? `Active jobs in ${place}: ${rows.join("; ")}${active.length > rows.length ? "; and more" : ""}.`
      : `No driver is on a job in ${place}.`;
    assertCitedIds(pack, `${answer} ${active.slice(0, 12).flatMap((order) => [order.id, order.driverId]).join(" ")}`);
    return { status: "answered", source: "local-rules", answer, citedIds: active.slice(0, 12).flatMap((order) => [order.id, ...(order.driverId ? [order.driverId] : [])]), timeoutMs };
  }

  if (/\bstale\b|\bsignals?\b|\bgps\b|location outdated|signals? are old|old signals?/.test(q)) {
    const pool = pack.drivers.filter((driver) => driver.stale && inScope(driver.zoneId, scope));
    const place = scope ? scope.label : "the Pune desk";
    const sample = pool.slice(0, 8).map((driver) => `${driver.name ? driver.name + " " : ""}${driver.id}`);
    const answer = pool.length
      ? `${pool.length} stale GPS signals in ${place}: ${sample.join(", ")}${pool.length > sample.length ? ", and more" : ""}.`
      : `No driver has a stale GPS signal in ${place}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (/\bdelivered\b|\bcompleted\b/.test(q) && !asksDeadline) {
    const done = pack.orders.filter((order) => order.status === "delivered" && inScope(order.zoneId, scope));
    const shown = done.slice(0, 8);
    const answer = done.length
      ? `Delivered orders: ${shown.map((order) => `${order.code} ${order.title}${order.driverId ? " with " + order.driverId : ""}`).join("; ")}${done.length > shown.length ? "; and more" : ""}.`
      : "No delivered order is on the live board.";
    assertCitedIds(pack, `${answer} ${shown.flatMap((order) => [order.id, order.driverId]).join(" ")}`);
    return { status: "answered", source: "local-rules", answer, citedIds: shown.flatMap((order) => [order.id, ...(order.driverId ? [order.driverId] : [])]), timeoutMs };
  }

  if (asksBoard(q) && !asksDeadline) {
    const open = pack.orders.filter((order) => order.status !== "delivered" && inScope(order.zoneId, scope));
    const late = open.filter((order) => order.late);
    const free = pack.drivers.filter((driver) => !driver.paused && !driver.busy && !driver.stale && inScope(driver.zoneId, scope));
    if(scope)return {status:"answered",source:"local-rules",answer:scope.label+" has "+open.length+" open orders, "+late.length+" late, and "+free.length+" free drivers.",citedIds:scope.ids,timeoutMs};
    const zones = pack.zones
      .map((row) => `${row.id} has ${row.driverCount} drivers and ${row.orderCount} open orders`)
      .join("; ");
    const answer = `The Pune desk has ${open.length} open orders, ${late.length} late, and ${free.length} free drivers. ${zones}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  const asksAssigned = /\bassigned\b|\bbusy\b|on a (?:job|delivery)/.test(q);
  const asksNames = (/\bnames?\b/.test(q) || /\blist\b/.test(q)) && /\bdrivers?\b/.test(q);
  if ((asksAssigned || asksNames) && !asksDeadline && !/\bfree\b|available|idle/.test(q)) {
    const pool = pack.drivers.filter((driver) => {
      const job = pack.orders.find((order) => order.driverId === driver.id && order.status !== "delivered");
      if (!asksAssigned) return inScope(driver.zoneId, scope);
      return (inScope(driver.zoneId, scope) && driver.busy) || Boolean(job && inScope(job.zoneId, scope));
    });
    const place = scope ? scope.label : "the Pune desk";
    const rows = pool.slice(0, 12).map((driver) => {
      const job = pack.orders.find((order) => order.driverId === driver.id && order.status !== "delivered");
      return `${driver.name} ${driver.id}${job ? " on " + job.code : ""}`;
    });
    const answer = pool.length
      ? `${asksAssigned ? "Assigned drivers" : "Drivers"} in ${place}: ${rows.join("; ")}${pool.length > rows.length ? "; and more" : ""}.`
      : `No ${asksAssigned ? "assigned driver" : "driver"} is in ${place}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: [...new Set([...(scope?.ids ?? []), ...citedIds(answer)])], timeoutMs };
  }

  if (asksDeadline) {
    const scope = scopeFromQuestion(pack, question) ?? { ids: pack.zones.map((zone) => zone.id), label: "Pune", named: false };
    const drivers = pack.drivers.filter((driver) => inScope(driver.zoneId, scope));
    if (drivers.some((driver) => !driver.updatedAt)) {
      return cannotAnswer(pack, timeoutMs, `Live location is missing for a driver in ${scope.label}.`, scope.ids);
    }

    const now = Date.now();
    const misses: { driverId: string; orderId: string }[] = [];
    let incomplete = false;
    for (const driver of drivers) {
      const assigned = pack.orders.filter(
        (order) => order.driverId === driver.id && order.status !== "delivered",
      );
      for (const order of assigned) {
        const miss = willMissDeadline(order, now);
        if (miss === null) {
          incomplete = true;
          continue;
        }
        if (miss) misses.push({ driverId: driver.id, orderId: order.id });
      }
    }
    if (incomplete) {
      return {
        status: "unknown",
        source: "local-rules",
        answer: cannotAnswer(pack, timeoutMs, `Deadline or ETA is missing for an assigned order in ${scope.label}.`, scope.ids).answer,
        citedIds: scope.ids,
        timeoutMs,
      };
    }
    const left = (order: FactPack["orders"][number]) => Math.round((Date.parse(order.deadline) - now) / 60_000);
    const running = drivers.flatMap((driver) => pack.orders
      .filter((order) => order.driverId === driver.id && order.status !== "delivered" && !misses.some((row) => row.orderId === order.id))
      .map((order) => `\n- ${driver.name} ${driver.id} on ${order.code} ${order.title}: ETA ${order.etaMinutes} min, ${left(order)} min left`));
    const unassigned = pack.orders.filter((order) => order.status === "created" && inScope(order.zoneId, scope) && willMissDeadline(order, now));
    const extra = `${running.length ? `\nOn track:${running.join("")}` : ""}${unassigned.length ? `\nAt risk with no driver yet: ${unassigned.slice(0, 5).map((order) => `${order.code} ${order.title}`).join("; ")}.` : ""}`;
    if (misses.length === 0) {
      const place = scope.label;
      const answer = `No live assigned driver in ${place} will miss a deadline.${extra}`;
      assertCitedIds(pack, answer);
      return { status: "answered", source: "local-rules", answer, citedIds: scope.ids, timeoutMs };
    }
    const place = scope.named ? scope.ids[0] : scope.label;
    const answer = `Drivers in ${place} who will miss a deadline: ${misses
      .map((row) => `${row.driverId} on ${row.orderId}`)
      .join("; ")}.` + extra;
    assertCitedIds(pack, answer);
    return {
      status: "answered",
      source: "local-rules",
      answer,
      citedIds: citedIds(answer),
      timeoutMs,
    };
  }

  if (/\bstale\b|\bsignal\b|\bgps\b|location outdated/.test(q)) {
    const pool = pack.drivers.filter((driver) => driver.stale && inScope(driver.zoneId, scope));
    const place = scope ? scope.label : "the Pune desk";
    const sample = pool.slice(0, 8).map((driver) => `${driver.name ? driver.name + " " : ""}${driver.id}`);
    const answer = pool.length
      ? `${pool.length} stale GPS signals in ${place}: ${sample.join(", ")}${pool.length > sample.length ? ", and more" : ""}.`
      : `No driver has a stale GPS signal in ${place}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (/\bwaiting\b|\bunassigned\b|\bwithout (?:a )?driver\b|\bneed(?:s)? a driver\b|\bunallocated\b/.test(q)) {
    const waiting = pack.orders.filter((order) => order.status === "created" && inScope(order.zoneId, scope));
    const place = scope ? scope.label : "the Pune desk";
    const shown = waiting.slice(0, 8);
    const answer = waiting.length
      ? `${waiting.length} unassigned orders in ${place}: ${shown.map((order) => `${order.code} ${order.title}`).join("; ")}${waiting.length > shown.length ? "; and more" : ""}.`
      : `No order is waiting for a driver in ${place}.`;
    assertCitedIds(pack, `${answer} ${shown.map((order) => order.id).join(" ")}`);
    return { status: "answered", source: "local-rules", answer, citedIds: shown.map((order) => order.id), timeoutMs };
  }

  if (/\bpause[d]?\b|\bon a break\b|\bbreak\b/.test(q)) {
    const pool = pack.drivers.filter((driver) => driver.paused && inScope(driver.zoneId, scope));
    const place = scope ? scope.label : "the Pune desk";
    const rows = pool.slice(0, 12).map((driver) => `${driver.name} ${driver.id}`);
    const answer = pool.length
      ? `Drivers on a break in ${place}: ${rows.join("; ")}${pool.length > rows.length ? "; and more" : ""}.`
      : `No driver is on a break in ${place}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (scope && /\borders?\b|\bdeliver(?:y|ies)\b|\bjobs?\b/.test(q) && !asksDeadline) {
    const open = pack.orders.filter((order) => order.status !== "delivered" && inScope(order.zoneId, scope));
    const shown = open.slice(0, 8);
    const answer = open.length
      ? `Open orders in ${scope.label}: ${shown.map((order) => `${order.code} ${order.title}, ${order.status}${order.late ? ", late" : ""}`).join("; ")}${open.length > shown.length ? "; and more" : ""}.`
      : `No open order is in ${scope.label}.`;
    assertCitedIds(pack, `${answer} ${shown.map((order) => order.id).join(" ")}`);
    return { status: "answered", source: "local-rules", answer, citedIds: [...scope.ids, ...shown.map((order) => order.id)], timeoutMs };
  }

  if (scope && (/\bdrivers?\b|\beveryone\b|\bwho\b/.test(q)) && !asksDeadline) {
    const pool = pack.drivers.filter((driver) => inScope(driver.zoneId, scope));
    const rows = pool.slice(0, 12).map((driver) => `${driver.name} ${driver.id}${driver.busy ? ", assigned" : driver.paused ? ", on a break" : ", free"}`);
    const answer = pool.length
      ? `Drivers in ${scope.label}: ${rows.join("; ")}${pool.length > rows.length ? "; and more" : ""}.`
      : `No driver is in ${scope.label}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: [...new Set([...scope.ids, ...citedIds(answer)])], timeoutMs, unmatched: true };
  }

  if (scope) return { ...zoneAnswer(pack, scope, timeoutMs), unmatched: true };

  const unmatched = words(question).filter((word) => word.length >= 4 && !ORDER_STOP.has(word));
  const reason = unmatched.length
    ? `I could not match "${unmatched.slice(0, 4).join(" ")}" to an order, driver, zone or desk question.`
    : "I could not tell which order, driver or zone you mean.";
  return { ...cannotAnswer(pack, timeoutMs, reason), unmatched: true };
}

function modelConfig() {
  const key = copilotApiKey();
  const base =
    process.env.COPILOT_BASE_URL ||
    (process.env.GROQ_API_KEY ? "https://api.groq.com/openai/v1" : "") ||
    (process.env.GEMINI_API_KEY ? "https://generativelanguage.googleapis.com/v1beta/openai" : "") ||
    (process.env.OPENAI_API_KEY ? "https://api.openai.com/v1" : "") ||
    "https://api.groq.com/openai/v1";
  const model =
    process.env.COPILOT_MODEL ||
    (process.env.GROQ_API_KEY ? "llama-3.1-8b-instant" : "") ||
    (process.env.GEMINI_API_KEY ? "gemini-2.0-flash" : "") ||
    (process.env.OPENAI_API_KEY ? "gpt-4o-mini" : "") ||
    "llama-3.1-8b-instant";
  return { key, base: base.replace(/\/$/, ""), model };
}

const CANONICAL = [
  "Which three orders should I prioritize?", "Which driver is the best choice for PN-0000?", "Optimize assignments for all pending orders",
  "If I assign drv-000 to PN-0000, how will it affect other deliveries?", "Which zone will face a driver shortage in the next 30 minutes?",
  "How many orders are likely to be delayed in the next hour?", "What is the probability of PN-0000 arriving on time?",
  "Who is the best performing driver today?", "What is the average delivery time?", "Which driver has rejected the most assignments?",
  "Compare today with yesterday", "Which orders are affected by the latest voice note?", "How many minutes of delay have traffic incidents caused today?",
  "Suggest alternative drivers for breakdowns", "Where is drv-000?", "What is the current assignment of drv-000?", "When will drv-000 finish?",
  "Who can replace drv-000?", "What is the status of PN-0000?", "Which orders are late?", "Which orders are unassigned?", "Which drivers are free?",
  "Which drivers are en route?", "Whose GPS is stale?", "Show delivered orders", "Board summary", "Assign the nearest available driver to PN-0000",
];

/** The model only rewrites wording. Every fact still comes from the desk calculation. */
async function askModel(question: string, focus: Focus, signal: AbortSignal): Promise<string> {
  const { key, base, model } = modelConfig();
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content: `Rewrite the dispatcher's message as the one question below with the same meaning. Keep any driver name, driver id, order code or zone from the message, replacing the placeholders. You may add "in <zone>". Output only that question, or NONE if nothing matches.\n${CANONICAL.join("\n")}`,
        },
        { role: "user", content: `${question}\nPrevious driver: ${focus.driverId ?? "none"}. Previous order: ${focus.orderId ?? "none"}.` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Model request failed with HTTP ${response.status}`);
  const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  return String(data.choices?.[0]?.message?.content ?? "").trim();
}

const PRONOUN = /\b(?:he|him|his|she|her|hers|they|them|it|its|that|this|same)\b/i;

function answerLocally(pack: FactPack, question: string, focus: Focus, history: DeskHistory, meaning = ""): CopilotAnswer {
  const timeoutMs = copilotTimeoutMs();
  if (!question.trim()) return cannotAnswer(pack, timeoutMs, "Ask a question about the live Pune board.");
  if (mentionedUnknownZone(pack, question).length) return cannotAnswer(pack, timeoutMs, "That place is not a zone on the live Pune board.");
  const driverId = question.match(/\bdrv-\w+/i)?.[0].toLowerCase();
  const code = question.match(/\bpn-\w+/i)?.[0].toUpperCase();
  const askedDriver = driverId ? pack.drivers.find((row) => row.id === driverId) : driverFromName(pack, question) ?? undefined;
  if (driverId && !askedDriver) return cannotAnswer(pack, timeoutMs, `There is no driver ${driverId.replace("drv-", "number ")} on the live board. Driver ids look like drv-014.`);
  const matches = code ? pack.orders.filter((row) => row.code.toUpperCase() === code) : ordersFromQuestion(pack, question);
  if (code && !matches.length) return cannotAnswer(pack, timeoutMs, `${code} is not on the live board.`);
  const askedOrder = code || !askedDriver ? (matches.length === 1 ? matches[0] : undefined) : undefined;
  const explicit = Boolean(askedDriver || askedOrder);

  const leftover = words(question).filter((word) => word.length >= 4 && !ORDER_STOP.has(word));
  const short = !leftover.length && /\b(?:eta|how long|how much|when|deliver|details?|where|status)\b/i.test(question) && !/\b(?:orders|drivers|which|all)\b/i.test(question);
  const follows = !explicit && (PRONOUN.test(question) || short);
  const scope = scopeFromQuestion(pack, question);
  const driver = askedDriver ?? (follows ? pack.drivers.find((row) => row.id === focus.driverId) : undefined);
  const pointed = code ? undefined : superlative(pack, history, question, focus);
  const order = pointed ?? askedOrder ?? (follows ? pack.orders.find((row) => row.id === focus.orderId) : undefined);

  const request = { question: meaning ? `${meaning} ${question}` : question, driver, order, explicit: explicit || Boolean(pointed), zoneIds: scope?.ids };
  const found = reason(pack, history, request, focus) ?? insight(pack, history, request) ?? select(pack, history, request, focus);
  if (found) {
    assertCitedIds(pack, `${found.answer} ${found.ids.join(" ")}`);
    return { status: found.status, source: "local-rules", answer: found.answer, citedIds: found.ids, timeoutMs, focus: found.focus && { ...found.focus, orderIds: found.focus.orderIds ?? focus.orderIds }, offers: found.offers?.length ? found.offers : undefined };
  }
  const subject = follows ? (driver?.id ?? order?.code) : undefined;
  const live = { ...pack, orders: pack.orders.map((row) => ({ ...row, etaMinutes: liveEta(pack, history, row).minutes })) };
  const answer = localRulesAnswer(live, subject ? `${question} ${subject}` : question);
  if (driver) return { ...answer, focus: { driverId: driver.id, orderId: pack.orders.find((row) => row.driverId === driver.id && row.status !== "delivered")?.id } };
  if (order) return { ...answer, focus: { orderId: order.id, driverId: order.driverId ?? undefined } };
  return answer;
}

export async function answerCopilot(pack: FactPack, asked: string, focus: Focus = {}, history: DeskHistory = EMPTY_HISTORY): Promise<CopilotAnswer> {
  const timeoutMs = copilotTimeoutMs();
  const question = toEnglish(asked);
  const local = answerLocally(pack, question, focus, history);
  // A refusal that names a missing record or field is final. Only unrecognized wording is worth another try.
  if (!local.unmatched) return local;
  const topic = closestTopic(question);
  if (topic) {
    const matched = answerLocally(pack, question, focus, history, topic);
    if (!matched.unmatched) return matched;
  }
  if (local.status === "answered") return local;

  const area = scopeFromQuestion(pack, question);
  const broad = (anything: boolean): CopilotAnswer | null => {
    const found = overview(pack, history, question, area?.ids, anything);
    if (!found) return null;
    assertCitedIds(pack, `${found.answer} ${found.ids.join(" ")}`);
    return { status: found.status, source: "local-rules", answer: found.answer, citedIds: found.ids, timeoutMs, focus: found.focus };
  };
  const subject = broad(false);
  if (subject) return subject;
  const intent = classify(question.toLowerCase().replace(/\b(?:north|south|east|west|central)\s+zone\b/g, ""));
  const canonical = intent ? { free: "free drivers", deadline: "driver deadlines", late: "late orders", board: "board summary", waiting: "unassigned orders", signal: "stale gps" }[intent] : undefined;
  if (canonical) {
    const place = area ? ` in ${area.named ? area.ids[0] : compassFromQuestion(question) + " zone"}` : "";
    return localRulesAnswer(pack, canonical + place);
  }
  const fallback = broad(true) ?? local;
  if (!copilotApiKey()) return fallback;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const rewritten = await askModel(question, focus, signal);
    if (!rewritten || /^none\b/i.test(rewritten)) return fallback;
    return { ...answerLocally(pack, rewritten, focus, history), source: "model" };
  } catch {
    return signal.aborted ? { ...local, status: "timeout", answer: "Copilot timed out.", source: "model" } : fallback;
  }
}
