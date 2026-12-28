import {classify} from "./intent.js";
import { assertCitedIds, citedIds, type FactPack } from "./facts.js";

export type CopilotAnswer = {
  status: "answered" | "unknown" | "timeout";
  source: "local-rules" | "model";
  answer: string;
  citedIds: string[];
  timeoutMs: number;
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

function zoneFromQuestion(pack: FactPack, question: string) {
  const q = question.toLowerCase();
  const byId = pack.zones.find((zone) => q.includes(zone.id.toLowerCase()));
  if (byId) return byId;
  return pack.zones.find((zone) => q.includes(zone.name.toLowerCase())) ?? null;
}

function mentionedUnknownZone(pack: FactPack, question: string) {
  if (/\b(?:north|east|south|west|central)\s+zone\b/i.test(question) && !zoneFromQuestion(pack, question)) return [question];
  const cited = citedIds(question).filter((id) => id.startsWith("zone-"));
  const allowed = new Set(pack.ids.zones.map((id) => id.toLowerCase()));
  return cited.filter((id) => !allowed.has(id));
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
    return {
      status: "unknown",
      source: "local-rules",
      answer: "unknown",
      citedIds: [],
      timeoutMs,
    };
  }

  const q = question.toLowerCase();
  const code=q.match(/\bpn-\d+\b/i)?.[0];
  if(code){
    const row=pack.orders.find(o=>o.code.toLowerCase()===code);
    if(!row)return {status:"unknown",source:"local-rules",answer:"unknown",citedIds:[],timeoutMs};
    return {status:"answered",source:"local-rules",answer:row.code+" · "+row.status+" · "+(row.driverId??"Unassigned")+" · ETA "+row.etaMinutes+" min · deadline "+row.deadline,citedIds:[row.id,...(row.driverId?[row.driverId]:[])],timeoutMs};
  }
  const asksDeadline = /deadline|miss/.test(q) || (/\blate\b/.test(q) && /driver/.test(q));
  const zone = zoneFromQuestion(pack, question);
  const namedDriver = question.match(/\bdrv-\d{3}\b/i)?.[0]?.toLowerCase() ?? null;

  if (namedDriver) {
    const driver = pack.drivers.find((row) => row.id === namedDriver);
    if (!driver) {
      return { status: "unknown", source: "local-rules", answer: "unknown", citedIds: [], timeoutMs };
    }
    const place = driver.zoneId ? `${driver.zoneId} (${driver.zoneName})` : "outside the six Pune zones";
    const job = pack.orders.find((order) => order.driverId === driver.id && order.status !== "delivered");
    const answer = job
      ? `${driver.id} is in ${place}, on ${job.id} ${job.code} ${job.title}, status ${job.status}. Signal is ${driver.stale ? "stale" : driver.quality}.`
      : `${driver.id} is in ${place}, ${driver.paused?"on a break":driver.busy?"reserved":driver.stale?"location outdated":"free for a new job"}. Signal is ${driver.stale ? "stale" : driver.quality}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (/\blate\b|overdue|needs attention/.test(q) && !/driver/.test(q)) {
    const late = pack.orders.filter((order) => order.late && order.status !== "delivered" && (!zone||order.zoneId===zone.id));
    const answer = late.length
      ? `Late orders in ${zone?.name??"Pune"}: ${late
          .slice(0, 8)
          .map((order) => {
            const where = order.zoneId ? ` in ${order.zoneId}` : "";
            const who = order.driverId ? ` with ${order.driverId}` : ", waiting for a driver";
            return `${order.code} ${order.title}${where}${who}`;
          })
          .join("; ")}.`
      : "No open order is late in "+(zone?.name??"Pune")+".";
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (/\bfree\b|available|idle/.test(q)) {
    const pool = pack.drivers.filter((driver) => !driver.paused && !driver.busy && !driver.stale && (!zone || driver.zoneId === zone.id));
    const scope = zone ? zone.id : "the Pune desk";
    const sample = pool.slice(0, 8).map((driver) => driver.id);
    const answer = pool.length
      ? `${pool.length} free drivers in ${scope}: ${sample.join(", ")}${pool.length > sample.length ? ", and more" : ""}.`
      : `No free driver is in ${scope}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (/\bboard\b|right now|summary|how many/.test(q) && !asksDeadline) {
    const open = pack.orders.filter((order) => order.status !== "delivered" && (!zone||order.zoneId===zone.id));
    const late = open.filter((order) => order.late);
    const free = pack.drivers.filter((driver) => !driver.paused && !driver.busy && !driver.stale && (!zone||driver.zoneId===zone.id));
    if(zone)return {status:"answered",source:"local-rules",answer:zone.name+" has "+open.length+" open orders, "+late.length+" late, and "+free.length+" free drivers.",citedIds:[zone.id],timeoutMs};
    const zones = pack.zones
      .map((row) => `${row.id} has ${row.driverCount} drivers and ${row.orderCount} open orders`)
      .join("; ");
    const answer = `The Pune desk has ${open.length} open orders, ${late.length} late, and ${free.length} free drivers. ${zones}.`;
    assertCitedIds(pack, answer);
    return { status: "answered", source: "local-rules", answer, citedIds: citedIds(answer), timeoutMs };
  }

  if (asksDeadline && !zone) {
    return {
      status: "unknown",
      source: "local-rules",
      answer: "unknown",
      citedIds: [],
      timeoutMs,
    };
  }

  if (asksDeadline && zone) {
    const drivers = pack.drivers.filter((driver) => driver.zoneId === zone.id);
    if (drivers.some((driver) => !driver.updatedAt)) {
      return {
        status: "unknown",
        source: "local-rules",
        answer: `unknown: live location is missing for a driver in ${zone.id}`,
        citedIds: [zone.id],
        timeoutMs,
      };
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
        answer: `unknown: deadline or ETA is missing for an assigned order in ${zone.id}`,
        citedIds: [zone.id],
        timeoutMs,
      };
    }
    if (misses.length === 0) {
      const answer = `No live assigned driver in ${zone.id} will miss a deadline.`;
      assertCitedIds(pack, answer);
      return { status: "answered", source: "local-rules", answer, citedIds: [zone.id], timeoutMs };
    }
    const answer = `Drivers in ${zone.id} who will miss a deadline: ${misses
      .map((row) => `${row.driverId} on ${row.orderId}`)
      .join("; ")}.`;
    assertCitedIds(pack, answer);
    return {
      status: "answered",
      source: "local-rules",
      answer,
      citedIds: citedIds(answer),
      timeoutMs,
    };
  }

  return {
    status: "unknown",
    source: "local-rules",
    answer: "unknown",
    citedIds: [],
    timeoutMs,
  };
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

async function askModel(question: string, signal: AbortSignal): Promise<string> {
  const { key, base, model } = modelConfig();
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "Classify this fleet question. Output only one label: board, free, late, deadline, signal, waiting, unknown.",
        },
        {
          role: "user",
          content: question,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`Model request failed with HTTP ${response.status}`);
  }
  const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  return String(data.choices?.[0]?.message?.content ?? "").trim();
}

export async function answerCopilot(pack: FactPack, question: string): Promise<CopilotAnswer> {
  const timeoutMs=copilotTimeoutMs();
  const unknown:CopilotAnswer={status:"unknown",source:"local-rules",answer:"unknown",citedIds:[],timeoutMs};
  const zone=zoneFromQuestion(pack,question);
  if(!question.trim() || mentionedUnknownZone(pack,question).length)return unknown;
  if(/\bdrv-\d+/i.test(question) && !/\bdrv-\d{3}\b/i.test(question))return unknown;
  if(!zone && /\b(?:in|near|around|within)\s+(?!pune\b|the pune\b|transit\b)[a-z]+/i.test(question))return unknown;
  if(/\b(?:drv-|pn-)/i.test(question))return localRulesAnswer(pack,question);
  const normalized=zone?question.toLowerCase().replace(zone.id.toLowerCase(),"").replace(zone.name.toLowerCase(),""):question;
  let intent=classify(normalized);
  let source: CopilotAnswer["source"] = "local-rules";
  if(!intent && copilotApiKey()){
    const signal=AbortSignal.timeout(timeoutMs);
    try{
      intent=await askModel(question,signal);
      if(intent) source="model";
    }
    catch{if(signal.aborted)return {...unknown,status:"timeout",answer:"Copilot timed out.",source:"model"};}
  }
  const scope=zone?" in "+zone.id:"";
  if(intent==="waiting"||intent==="signal"){
    const ids=intent==="waiting"
      ? pack.orders.filter(o=>o.status==="created"&&(!zone||o.zoneId===zone.id)).map(o=>o.id)
      : pack.drivers.filter(d=>d.stale&&(!zone||d.zoneId===zone.id)).map(d=>d.id);
    const shown=ids.slice(0,10);
    return {status:"answered",source,timeoutMs,citedIds:shown,answer:ids.length+" "+(intent==="waiting"?"unassigned orders":"stale GPS signals")+scope+(shown.length?": "+shown.join(", "):".")};
  }
  const templates=new Map([["free","free drivers"],["deadline","driver deadlines"],["late","late orders"],["board","board summary"]]);
  const canonical=intent?templates.get(intent):undefined;
  if(intent && !canonical)return unknown;
  const answer=localRulesAnswer(pack,canonical?canonical+scope:question);
  return canonical?{...answer,source}:answer;
}
