// Run against a throwaway demo. This creates 105 orders and binds the demo driver.
import assert from "node:assert/strict";
import {driverQueue} from "../../web/lib/driverQueue.ts";
const base=process.env.BACKEND_URL||"http://127.0.0.1:4000";
const http=globalThis.fetch;
async function request(path,cookie,body){
  const response=await http(base+path,{method:body?"POST":"GET",headers:{cookie,"content-type":"application/json"},body:JSON.stringify(body)});
  const data=await response.json();
  assert(response.ok,JSON.stringify(data));
  return {...data,cookie:response.headers.get("set-cookie")?.split(";")[0]};
}
const desk=(await request("/auth/login","",{username:"dispatcher",password:"Dispatch!2026"})).cookie;
const driver=(await request("/auth/login","",{username:"driver",password:"Driver!2026"})).cookie;
const id=(await request("/dispatcher/facts",desk)).drivers.find(d=>!d.busy&&!d.stale).id;
const bound=(await request("/driver/bind",driver,{driverId:id})).cookie;
const start=(await request("/dispatcher/events?limit=1",desk)).latestSeq;
const jobs=[];
for(let i=0;i<105;i++){
 const {order}=await request("/dispatcher/orders",desk,{idempotencyKey:crypto.randomUUID(),pickupLat:18.52,pickupLng:73.85,dropoffLat:18.53,dropoffLng:73.84,deadline:new Date(Date.now()+3600000).toISOString()});
 jobs.push(order.id);
}
let cursor=start;
const events=[];
for(;;){
 const {events:batch}=await request("/dispatcher/events?afterSeq="+cursor,desk);
 if(!batch.length)break;
 for(const event of batch){assert(event.seq>cursor);cursor=event.seq;events.push(event);}
}
assert.equal(events.filter(e=>e.kind==="order.created"&&jobs.includes(e.entityId)).length,jobs.length);
console.log("105 events recovered exactly once across pages");
const job=jobs[0];
const offer=async()=> (await request("/dispatcher/orders/"+job+"/assign",desk,{driverId:id,idempotencyKey:crypto.randomUUID()})).assignment;
const first=await offer();
await request("/driver/offer/"+first.id,bound,{decision:"rejected"});
const second=await offer();
await request("/driver/offer/"+second.id,bound,{decision:"accepted"});
const db=new Map();
globalThis.localStorage={getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};
let online=false;
Object.defineProperty(navigator,"onLine",{get:()=>online});
const queue=driverQueue(id);
const path="/driver/orders/"+job+"/status";
const writes=[];
let release;
const wait=new Promise(resolve=>{release=resolve;});
globalThis.fetch=async(url,init)=>{
 const data=JSON.parse(init.body);
 writes.push(data.status||"ping");
 if(writes.length===1)await wait;
 return http(base+url,{...init,headers:{...init.headers,cookie:bound}});
};
await queue.sendOrQueue("ping","/driver/pings",{lat:18.52,lng:73.85,seq:Date.now(),recordedAt:new Date().toISOString(),quality:"good"});
await queue.sendOrQueue("status",path,{status:"picked_up"});
assert.equal(queue.queueLength(),2);
assert.equal(writes.length,0);
online=true;
const a=queue.flushQueue(), b=queue.flushQueue();
const c=queue.sendOrQueue("status",path,{status:"delivered"});
release();
await Promise.all([a,b,c]);
assert.deepEqual(writes,["ping","picked_up","delivered"]);
assert.equal(queue.queueLength(),0);
assert.equal((await request("/dispatcher/facts",desk)).orders.find(o=>o.id===job).status,"delivered");
console.log("Rejected and re-offered. Offline FIFO and concurrent reconnect passed",writes);
const expiring=(await request("/dispatcher/orders/"+jobs[1]+"/assign",desk,{driverId:id,idempotencyKey:crypto.randomUUID()})).assignment;
assert(Math.abs(Date.parse(expiring.expires_at)-Date.now()-30000)<1500);
await new Promise(r=>setTimeout(r,32500));
assert.equal((await request("/dispatcher/facts",desk)).orders.find(o=>o.id===jobs[1]).status,"created");
console.log("Expired after 30 seconds and returned to dispatch");
