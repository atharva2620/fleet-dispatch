// Use an isolated database and pause the ordinary simulator first.
import {loadGraph} from "../../simulator/dist/graph.js";
import {createFleet} from "../../simulator/dist/fleet.js";
import {setTimeout as sleep} from "node:timers/promises";
import WebSocket from "ws";
import {once} from "node:events";
import assert from "node:assert/strict";
const base=process.env.BACKEND_URL||"http://127.0.0.1:4000";
const graph=await loadGraph();
const login=await fetch(base+"/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:"dispatcher",password:"Dispatch!2026"})});
const cookie=login.headers.get("set-cookie").split(";")[0];
const {ticket}=await (await fetch(base+"/auth/ws-ticket",{headers:{cookie}})).json();
const socket=new WebSocket(base.replace(/^http/,"ws")+"/ws?ticket="+encodeURIComponent(ticket));
await once(socket,"open");
const expected=new Map();
let latency=[];
socket.on("message",raw=>{
 const m=JSON.parse(String(raw));
 if(m.type!=="driver.ping")return;
 const key=m.driverId+":"+m.seq;
 if(!expected.has(key))return;
 latency.push(Date.now()-expected.get(key));
 expected.delete(key);
});
async function pulse(fleet){
 const {pings}=fleet.step(1);
 const sent=Date.now();
 for(const ping of pings)expected.set(ping.driverId+":"+ping.seq,sent);
 const response=await fetch(base+"/simulator/pings",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+(process.env.SIMULATOR_KEY||"local-simulator-key")},body:JSON.stringify({pings}),signal:AbortSignal.timeout(12000)});
 const json=await response.json();
 if(!response.ok)throw Error(response.status+" "+json.error);
 assert(json.results.every(row=>row.acceptedLive),"out-of-order ingest");
}
let passed=0;
try{
 for(const count of [50,100,200,300,400,500,650,800,999,1000]){
  const fleet=createFleet(graph,count,2026,{dropChance:0,badChance:.05});
  latency=[];
  try{
   const batches=[];
   for(let i=0;i<5;i++){
    batches.push(pulse(fleet).then(()=>null,e=>e));
    await sleep(1000);
    const failure=(await Promise.race([batches[i],Promise.resolve(null)]));
    if(failure)throw failure;
   }
   const error=(await Promise.all(batches)).find(Boolean);
   if(error)throw error;
   for(let i=0;expected.size&&i<100;i++)await sleep(20);
   assert.equal(expected.size,0,"unreceived WebSocket pings");
   assert.equal(latency.length,5*count);
   latency.sort((a,b)=>a-b);
   const maxMs=latency.at(-1);
   console.log(JSON.stringify({count,received:latency.length,p95Ms:latency[Math.floor(latency.length*.95)],maxMs}));
   if(maxMs>2000)throw Error("WebSocket delivery exceeded two seconds");
   passed=count;
  }catch(error){console.log(JSON.stringify({lastPassed:passed,firstFailure:count,reason:error.message}));break;}
 }
}finally{socket.close();}
