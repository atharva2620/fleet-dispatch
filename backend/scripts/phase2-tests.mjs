const BACKEND = process.env.BACKEND_URL || "http://127.0.0.1:4000";

function cookieHeader(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  if (raw.length) return raw.map((part) => part.split(";")[0]).join("; ");
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function login(username, password) {
  const response = await fetch(`${BACKEND}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const cookie = cookieHeader(response);
  if (!response.ok || !cookie) throw new Error(`login failed for ${username}`);
  return cookie;
}

async function call(cookie, path, init = {}) {
  const response = await fetch(`${BACKEND}${path}`, {
    ...init,
    headers: {
      Cookie: cookie,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const body = await response.json();
  return { status: response.status, body };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const dispatcher = await login("dispatcher", "Dispatch!2026");
const driver = await login("driver", "Driver!2026");

const facts = await call(dispatcher, "/dispatcher/facts");
assert(facts.status === 200, "facts should be dispatcher-only success");
assert(facts.body.drivers.length === 50, "fact pack should include 50 drivers");
assert(facts.body.zones.length === 6, "fact pack should include 6 zones");
assert(facts.body.orders.length > 0, "fact pack should include live orders");
assert(facts.body.orders.every((order) => "etaMinutes" in order && "deadline" in order), "orders need ETA and deadline");

const driverFacts = await call(driver, "/dispatcher/facts");
assert(driverFacts.status === 403, "driver cannot read the fact pack");

const liveId = facts.body.ids.drivers[0];
const zoneId = facts.body.ids.zones[0];
const orderId = facts.body.ids.orders[0];
const okCite = await call(dispatcher, "/dispatcher/facts/check", {
  method: "POST",
  body: JSON.stringify({ text: `${liveId} ${zoneId} ${orderId}` }),
});
assert(okCite.status === 200, "live ids should pass citation check");
const badCite = await call(dispatcher, "/dispatcher/facts/check", {
  method: "POST",
  body: JSON.stringify({ text: "drv-999 zone-notreal" }),
});
assert(badCite.status === 409, "invented ids should fail citation check");

const copilot = await call(dispatcher, "/dispatcher/copilot", {
  method: "POST",
  body: JSON.stringify({ question: `Which drivers in ${zoneId} will miss a deadline?` }),
});
assert(copilot.status === 200, "copilot should answer");
assert(["local-rules", "model"].includes(copilot.body.source), "copilot source missing");
const cited = `${copilot.body.answer}`.match(/\b(?:drv-\d{3}|ord-[0-9a-f-]{36}|zone-[a-z]+)\b/gi) ?? [];
const allowed = new Set([...facts.body.ids.drivers, ...facts.body.ids.orders, ...facts.body.ids.zones]);
assert(cited.every((id) => allowed.has(id)), `copilot cited unknown id: ${cited.join(",")}`);

const unknown = await call(dispatcher, "/dispatcher/copilot", {
  method: "POST",
  body: JSON.stringify({ question: "Which drivers in zone-notreal will miss a deadline?" }),
});
assert(unknown.body.status === "unknown", "missing zone should be unknown");
assert((unknown.body.answer.match(/drv-\d{3}|ord-|zone-notreal/) ?? []).length === 0, "unknown answer invented an id");

const driverCopilot = await call(driver, "/dispatcher/copilot", {
  method: "POST",
  body: JSON.stringify({ question: "Which drivers in zone-baner will miss a deadline?" }),
});
assert(driverCopilot.status === 403, "driver cannot use copilot");

const created = await call(dispatcher, "/dispatcher/orders", {
  method: "POST",
  body: JSON.stringify({
    idempotencyKey: `phase2-test-${Date.now()}`,
    pickupLat: 18.5204,
    pickupLng: 73.8567,
    dropoffLat: 18.53,
    dropoffLng: 73.85,
    deadline: new Date(Date.now()+3600000).toISOString(),
  }),
});
assert(created.status === 201, "order create failed");
const suggestions = await call(dispatcher, `/dispatcher/orders/${created.body.order.id}/suggestions`);
assert(suggestions.status === 200, "suggestions failed");
assert(suggestions.body.suggestions.length === 3, "expected top three suggestions");
assert(suggestions.body.suggestions.every((row) => row.reasons.length > 0), "suggestions need reasons");
assert(suggestions.body.nearest?.driverId, "nearest baseline missing");
assert(suggestions.body.confirmed === false, "dispatcher must still confirm");
const stillCreated = await call(dispatcher, "/dispatcher/orders");
const current = stillCreated.body.orders.find((order) => order.id === created.body.order.id);
assert(current.status === "created", "suggestions must not assign");

const available=facts.body.drivers.find(d=>!d.busy && !d.stale);
assert(available,"a free test vehicle is required");
const binding=await fetch(BACKEND+"/driver/bind",{method:"POST",headers:{Cookie:driver,"Content-Type":"application/json"},body:JSON.stringify({driverId:available.id})});
assert(binding.ok,"driver binding failed");
const bound=cookieHeader(binding);
const noAudio = await call(bound, "/driver/voice-notes", {
  method: "POST",
  body: JSON.stringify({ transcript: "Traffic delay in Baner 12 minutes" }),
});
assert(noAudio.status === 400, "audio path must reject a note with no recording");

const order=created.body.order;
const assign=await call(dispatcher,"/dispatcher/orders/"+order.id+"/assign",{method:"POST",body:JSON.stringify({driverId:available.id,idempotencyKey:"qa-"+order.id})});
assert(assign.status===201,"offer failed");
const early=await call(dispatcher,"/dispatcher/orders/"+order.id+"/status",{method:"POST",body:JSON.stringify({status:"picked_up"})});
assert(early.status===409,"dispatcher must wait for acceptance");
const answered=await call(bound,"/driver/offer/"+assign.body.assignment.id,{method:"POST",body:JSON.stringify({decision:"accepted"})});
assert(answered.status===200,"accept failed");
const report=(transcript,requestId)=>call(bound,"/driver/voice-notes",{method:"POST",body:JSON.stringify({typedBackup:true,transcript,requestId})});
for(const text of ["Arriving in 10 minutes","No delay, arriving in five minutes","Reached Koregaon Park"]){
  const update=await report(text);
  assert(update.status===201&&!update.body.updatedOrderIds.length&&update.body.note.delayMinutes===0,"Unexpected ETA update");
}
const sendDelay=()=>report("Traffic in Baner, twelve minutes late","qa-"+order.id);
const [incident,retry]=await Promise.all([sendDelay(),sendDelay()]);
assert(incident.body.note?.id===retry.body.note?.id,"Retry created two reports");
assert(incident.status===201 && incident.body.note.delayMinutes===12 && incident.body.note.location==="Baner" && incident.body.updatedOrderIds.includes(order.id),"incident failed");
const after=(await call(dispatcher,"/dispatcher/facts")).body.orders.find(o=>o.id===order.id);
assert(after.etaMinutes===order.etaMinutes+12,"ETA did not change by 12 minutes");
const inbox="/dispatcher/voice-notes";
const found=await call(dispatcher,inbox+"?filter=changed&q="+order.code);
const change=found.body.notes?.find(n=>n.id===incident.body.note.id)?.impact[0];
assert(change?.before===order.etaMinutes&&change.after===after.etaMinutes&&change.code===order.code,"Inbox missing ETA history "+JSON.stringify(found.body).slice(0,125));
assert((await call(dispatcher,inbox+"/"+incident.body.note.id+"/review",{method:"POST"})).body.changed,"Review not saved");
const unread=await call(dispatcher,inbox+"?filter=unread&q="+order.code);
assert(unread.body.total===0,"Review still pending");
console.log("Neutral reports, concurrent retries, ETA history, order search and review passed");
if(process.env.TEST_NOTE_WAV){
  const audioBase64=(await import("node:fs")).readFileSync(process.env.TEST_NOTE_WAV).toString("base64");
  const audio=await call(bound,"/driver/voice-notes",{method:"POST",body:JSON.stringify({audioBase64,shareAudio:true,mimeType:"audio/wav"})});
  const revised=(await call(dispatcher,"/dispatcher/facts")).body.orders.find(o=>o.id===order.id);
  assert(audio.status===201 && audio.body.note.source==="audio" && audio.body.note.location==="Shivajinagar" && audio.body.note.delayMinutes===12 && revised.etaMinutes===after.etaMinutes+12,"Audio report failed: "+JSON.stringify(audio.body));
  const replay=inbox+"/"+audio.body.note.id+"/audio";
  assert((await call(dispatcher,replay)).body.audio===audioBase64,"Replay mismatch");
  assert((await call(bound,replay)).status===403,"Recording must be scoped to dispatch");
  console.log("Whisper confirmed",audio.body.note.transcript,audio.body.note.location,after.etaMinutes,"->",revised.etaMinutes);
}
for(const status of ["picked_up","delivered"]){
  const advanced=await call(bound,"/driver/orders/"+order.id+"/status",{method:"POST",body:JSON.stringify({status})});
  assert(advanced.body.order?.status===status,"driver transition failed: "+JSON.stringify(advanced.body));
}
const closed=await report("Puncture at Baner, twenty five minutes late");
assert(closed.status===201&&closed.body.note.type==="incident"&&closed.body.note.delayMinutes===25&&!closed.body.updatedOrderIds.length,"Closed delivery should be unaffected");
console.log("Typed incident and delivery verified. ETA",order.etaMinutes,"->",after.etaMinutes);
console.log(
  JSON.stringify(
    {
      facts: { drivers: facts.body.drivers.length, orders: facts.body.orders.length, zones: facts.body.zones.length },
      copilot: { status: copilot.body.status, source: copilot.body.source, cited },
      suggestions: suggestions.body.suggestions.map((row) => row.driverId),
      nearest: suggestions.body.nearest.driverId,
    },
    null,
    2,
  ),
);
