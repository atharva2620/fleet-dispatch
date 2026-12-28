import test from "node:test";
import assert from "node:assert/strict";
import { localRulesAnswer } from "../dist/copilot.js";
import { structureTranscript } from "../dist/voice.js";
import { assertCitedIds } from "../dist/facts.js";
import { dispatchScore } from "../dist/suggest.js";
const pack={
  zones:[
    {id:"zone-baner",name:"Baner",lat:18.58655,lng:73.865},
    {id:"zone-hinjewadi",name:"Hinjewadi",lat:18.58655,lng:73.798},
    {id:"zone-kharadi",name:"Kharadi",lat:18.56655,lng:73.93955},
    {id:"zone-shivajinagar",name:"Shivajinagar",lat:18.54,lng:73.865},
    {id:"zone-kothrud",name:"Kothrud",lat:18.51195,lng:73.798},
    {id:"zone-hadapsar",name:"Hadapsar",lat:18.49195,lng:73.90455},
  ],
  orders:[],
  drivers:[],
  ids:{zones:["zone-baner","zone-hinjewadi","zone-kharadi","zone-shivajinagar","zone-kothrud","zone-hadapsar"],drivers:[],orders:[]},
};
test("unknown locations never fall through to a whole-fleet deadline answer",()=>{
  assert.equal(localRulesAnswer(pack,"Which drivers in zone-notreal will miss a deadline?").status,"unknown");
});
test("West Zone assigned-driver questions list live names",async()=>{
  const snapshot={
    ...pack,
    drivers:[
      {id:"drv-014",name:"Neha Kale",busy:true,zoneId:"zone-kothrud",paused:false,stale:false},
      {id:"drv-003",name:"Amit Jadhav",busy:false,zoneId:"zone-kothrud",paused:false,stale:false},
    ],
    orders:[{id:"ord-pn-2107",code:"PN-2107",driverId:"drv-014",status:"picked_up",zoneId:"zone-hadapsar"}],
    ids:{...pack.ids,drivers:["drv-014","drv-003"],orders:["ord-pn-2107"]},
  };
  const result=await answerCopilot(snapshot,"List the driver names assigned in West Zone");
  assert.equal(result.status,"answered");
  assert.match(result.answer,/Neha Kale drv-014 on PN-2107/);
  assert.doesNotMatch(result.answer,/Amit Jadhav/);
});
test("order questions match merchant and customer names",async()=>{
  const snapshot={
    ...pack,
    drivers:[{id:"drv-014",name:"Neha Kale",busy:true,zoneId:"zone-baner",paused:false,stale:false,quality:"good",updatedAt:"2026-12-28T03:00:00.000Z"}],
    orders:[{id:"ord-pn-2110",code:"PN-2110",title:"Lab samples, keep cool",merchant:"Sahyadri Hospital, Bibwewadi",customerName:"Sahyadri lab",pickupLabel:"Sahyadri Hospital",dropoffLabel:"Sassoon collection, Pune",status:"created",driverId:null,zoneId:"zone-hadapsar",zoneName:"Hadapsar",etaMinutes:8,deadline:"2026-12-28T01:21:11.075Z",late:true}],
    ids:{...pack.ids,drivers:["drv-014"],orders:["ord-pn-2110"]},
  };
  const waiting=await answerCopilot(snapshot,"Which driver is running the sahyadri labs order?");
  assert.equal(waiting.status,"answered");
  assert.match(waiting.answer,/No driver is running PN-2110/);
  snapshot.orders[0].driverId="drv-014";
  snapshot.orders[0].status="picked_up";
  const running=await answerCopilot(snapshot,"Which driver is running the sahyadri labs order?");
  assert.match(running.answer,/Neha Kale drv-014 is running PN-2110/);
});
test("North Zone deadline questions use the live northern zones",async()=>{
  const result=await answerCopilot(pack,"Which drivers in North Zone will miss their deadline?");
  assert.equal(result.status,"answered");
  assert.match(result.answer,/North Zone \(zone-baner, zone-hinjewadi, zone-kharadi\)/);
  assert.deepEqual(result.citedIds,["zone-baner","zone-hinjewadi","zone-kharadi"]);
});
test("reject invented drivers",()=>assert.throws(()=>assertCitedIds(pack,"drv-998")));
test("parse spoken and typed minutes",()=>{
  for (const minutes of ["12","twelve"]) {
    const transcript="Traffic delay in Baner "+minutes+" minutes";
    assert.deepEqual(structureTranscript(transcript),{type:"delay",delayMinutes:12,location:"Baner",transcript});
  }
});
test("prefer a fresh fix given equal distance and slack",()=>{
  const score=stale=>dispatchScore(1,true,{stale,quality:"good"},5);
  assert(score(false)>score(true));
});

import {answerCopilot} from "../dist/copilot.js";
import {classify} from "../dist/intent.js";
test("classify varied requests using local examples",()=>{
  for(const [text,intent] of [["spare capacity","free"],["orders without drivers","waiting"],["stale GPS","signal"],["where is my pizza",null]])assert.equal(classify(text),intent);
});
test("location-specific summaries exclude other zones and stale GPS",async()=>{
  const snapshot={...pack,drivers:[{id:"drv-001",stale:true,zoneId:"zone-baner",paused:false,busy:false},{id:"drv-002",stale:false,zoneId:"zone-baner",paused:false,busy:false}],orders:[{zoneId:"zone-other",status:"created"}]};
  const result=await answerCopilot(snapshot,"Board summary in Baner");
  assert.match(result.answer,/0 open orders, 0 late, and 1 free driver/);
  assert.equal((await answerCopilot(snapshot,"How many drivers are free in Atlantis?")).status,"unknown");
});
test("incident duration is never silently invented",()=>{
  assert.equal(structureTranscript("Traffic delay near Kharadi").delayMinutes,0);
  assert.equal(structureTranscript("Puncture in Baner, delayed 15 minutes").type,"incident");
});
