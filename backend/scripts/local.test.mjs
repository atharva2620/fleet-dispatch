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
test("natural order, zone, and driver questions read the live pack",async()=>{
  const snapshot={
    ...pack,
    drivers:[
      {id:"drv-014",name:"Neha Kale",busy:true,zoneId:"zone-shivajinagar",zoneName:"Shivajinagar",paused:false,stale:false,quality:"good",updatedAt:"2026-12-28T03:00:00.000Z"},
      {id:"drv-008",name:"Meera Joshi",busy:true,zoneId:"zone-kothrud",zoneName:"Kothrud",paused:false,stale:false,quality:"good",updatedAt:"2026-12-28T03:00:00.000Z"},
      {id:"drv-003",name:"Amit Jadhav",busy:false,zoneId:"zone-kothrud",zoneName:"Kothrud",paused:false,stale:false,quality:"good",updatedAt:"2026-12-28T03:00:00.000Z"},
    ],
    orders:[
      {id:"ord-pn-2107",code:"PN-2107",title:"Birthday cake, keep upright",merchant:"Kayani Bakery, Camp",customerName:"Farah Shaikh",pickupLabel:"Kayani Bakery, Camp",dropoffLabel:"Koregaon Park Lane 6",status:"picked_up",driverId:"drv-014",zoneId:"zone-shivajinagar",zoneName:"Shivajinagar",etaMinutes:12,deadline:"2026-12-28T06:00:00.000Z",late:false},
      {id:"ord-pn-2110",code:"PN-2110",title:"Lab samples, keep cool",merchant:"Sahyadri Hospital, Bibwewadi",customerName:"Sahyadri lab",pickupLabel:"Sahyadri Hospital",dropoffLabel:"Sassoon collection, Pune",status:"created",driverId:null,zoneId:"zone-hadapsar",zoneName:"Hadapsar",etaMinutes:8,deadline:"2026-12-28T01:21:11.075Z",late:true},
      {id:"ord-pn-2105",code:"PN-2105",title:"Tiffin: 2 veg thalis",merchant:"Asha Tiffin, Hadapsar",customerName:"Kiran Magar",pickupLabel:"Asha Tiffin, Hadapsar",dropoffLabel:"Magarpatta City, Hadapsar",status:"created",driverId:null,zoneId:"zone-hadapsar",zoneName:"Hadapsar",etaMinutes:10,deadline:"2026-12-28T02:00:00.000Z",late:true},
      {id:"ord-pn-2106",code:"PN-2106",title:"Documents for clinic",merchant:"Joshi Clinic, Deccan",customerName:"Dr. Joshi",pickupLabel:"Joshi Clinic, Deccan",dropoffLabel:"Pune Station cloak desk",status:"assigned",driverId:"drv-008",zoneId:"zone-kothrud",zoneName:"Kothrud",etaMinutes:14,deadline:"2026-12-28T07:00:00.000Z",late:false},
    ],
    ids:{...pack.ids,drivers:["drv-014","drv-008","drv-003"],orders:["ord-pn-2107","ord-pn-2110","ord-pn-2105","ord-pn-2106"]},
  };
  const cake=await answerCopilot(snapshot,"Where is the birthday cake going?");
  assert.equal(cake.status,"answered");
  assert.match(cake.answer,/PN-2107/);
  assert.match(cake.answer,/Koregaon Park Lane 6/);
  const lab=await answerCopilot(snapshot,"What is the status of the lab samples?");
  assert.equal(lab.status,"answered");
  assert.match(lab.answer,/PN-2110/);
  assert.match(lab.answer,/waiting for a driver/);
  const late=await answerCopilot(snapshot,"Is PN-2105 late?");
  assert.match(late.answer,/PN-2105 .* is late/);
  const zone=await answerCopilot(snapshot,"Tell me about Hadapsar");
  assert.equal(zone.status,"answered");
  assert.match(zone.answer,/Hadapsar has/);
  const delayed=await answerCopilot(snapshot,"Show delayed orders in Hadapsar");
  assert.match(delayed.answer,/PN-2110/);
  assert.match(delayed.answer,/PN-2105/);
  assert.doesNotMatch(delayed.answer,/PN-2107/);
  const drivers=await answerCopilot(snapshot,"Which drivers are in Kothrud?");
  assert.match(drivers.answer,/Meera Joshi drv-008/);
  assert.match(drivers.answer,/Amit Jadhav drv-003/);
  assert.doesNotMatch(drivers.answer,/free drivers in/);
  const meera=await answerCopilot(snapshot,"Where is Meera Joshi?");
  assert.match(meera.answer,/Meera Joshi drv-008/);
  assert.match(meera.answer,/PN-2106/);
  const enroute=await answerCopilot(snapshot,"Drivers which are enroute?");
  assert.equal(enroute.status,"answered");
  assert.match(enroute.answer,/Neha Kale drv-014 on PN-2107/);
  assert.doesNotMatch(enroute.answer,/Meera Joshi/);
  const transit=await answerCopilot(snapshot,"Which drivers are en route?");
  assert.match(transit.answer,/Neha Kale drv-014/);
  const details=await answerCopilot(snapshot,"Neha Kale order details");
  assert.match(details.answer,/PN-2107/);
  assert.match(details.answer,/ETA 12 min/);
  const eta=await answerCopilot(snapshot,"how much eta for neha to deliver order?");
  assert.equal(eta.status,"answered");
  assert.match(eta.answer,/Neha Kale drv-014/);
  assert.match(eta.answer,/ETA 12 min/);
  const follow=await answerCopilot(snapshot,"how much eta?",["drv-014","ord-pn-2107"]);
  assert.match(follow.answer,/ETA 12 min/);
  const busy=await answerCopilot(snapshot,"Who is busy right now?");
  assert.match(busy.answer,/Neha Kale|Meera Joshi/);
  assert.doesNotMatch(busy.answer,/Pune desk has/);
  const pizza=await answerCopilot(snapshot,"Where is my pizza?");
  assert.equal(pizza.status,"unknown");
  assert.match(pizza.answer,/pizza/);
  const refusal=await answerCopilot(snapshot,"I cannot answer that from the live board");
  assert.notEqual(refusal.answer.startsWith("The Pune desk has"),true);
});
test("incident duration is never silently invented",()=>{
  assert.equal(structureTranscript("Traffic delay near Kharadi").delayMinutes,0);
  assert.equal(structureTranscript("Puncture in Baner, delayed 15 minutes").type,"incident");
});
