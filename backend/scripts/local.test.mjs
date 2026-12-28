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
import {matchAll} from "../dist/insights.js";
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
  const follow=await answerCopilot(snapshot,"how much eta?",{driverId:"drv-014",orderId:"ord-pn-2107"});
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

const minutes=n=>new Date(Date.now()+n*60000).toISOString();
const at=(id,name,lat,lng,extra={})=>({id,name,lat,lng,busy:false,paused:false,stale:false,quality:"good",zoneId:"zone-kothrud",zoneName:"Kothrud",updatedAt:minutes(0),...extra});
const job=(n,title,due,extra={})=>({id:`ord-pn-${n}`,code:`PN-${n}`,title,merchant:"Shop",customerName:"Asha",pickupLabel:"Shop",dropoffLabel:"World Trade Center",status:"created",driverId:null,zoneId:"zone-kothrud",zoneName:"Kothrud",
  pickupLat:18.51,pickupLng:73.81,dropoffLat:18.52,dropoffLng:73.83,etaMinutes:8,deadline:minutes(due),updatedAt:minutes(-60),late:due<0,...extra});
const desk={...pack,
  drivers:[at("drv-001","Asha Rao",18.511,73.811),at("drv-002","Ravi Patil",18.53,73.84),at("drv-008","Meera Joshi",18.515,73.815,{busy:true})],
  orders:[job(2101,"Filter coffee",120),job(2110,"Lab samples",-30),job(2106,"Clinic papers",90,{status:"assigned",driverId:"drv-008"}),job(2108,"Phone screen replacement kit",-300,{status:"delivered",driverId:"drv-001",late:false})],
  zones:[{id:"zone-kothrud",name:"Kothrud",driverCount:3,orderCount:3}]};
desk.ids={drivers:desk.drivers.map(d=>d.id),orders:desk.orders.map(o=>o.id),zones:["zone-kothrud"]};
const past={delivered:[],created:[],audit:[{action:"reject",driverId:"drv-002",at:minutes(-1)}],
  notes:[{id:"n1",driverId:"drv-008",transcript:"Traffic jam, 12 minutes",type:"delay",delayMinutes:12,impact:[],at:minutes(0)}]};
const say=(q,focus)=>answerCopilot(desk,q,focus,past);
test("decisions and forecasts are computed from the desk",async()=>{
  assert.match((await say("Which three orders should I prioritize right now and why?")).answer,/^Handle these first[^\n]*\n- PN-2110/);
  assert.match((await say("If I assign drv-008 to PN-2101, how will it affect other deliveries?")).answer,/one active job per driver/);
  const plan=await say("Can you optimize assignments for all pending orders simultaneously?");
  assert.equal(new Set(plan.offers.map(o=>o.driverId)).size,2);
  assert.match((await say("What is the probability of PN-2106 arriving on time?")).answer,/About \d+%.*\n[\s\S]*estimate/);
  assert.match((await say("Which driver has rejected the most assignments?")).answer,/Ravi Patil drv-002/);
  assert.match((await say("How many minutes of delay have traffic incidents caused today?")).answer,/12 min of traffic delay/);
  assert.deepEqual(matchAll([[1,2],[1,9]]),[1,0]);
});
test("follow-up pronouns keep the driver and job",async()=>{
  let focus;
  for(const q of ["Where is drv-008?","What is his current assignment?","When will he finish it?","Who can replace him?"]){
    const answer=await say(q,focus);
    assert.equal(answer.status,"answered",q);
    assert.match(answer.answer,/PN-2106/,q);
    assert.equal(answer.focus.driverId,"drv-008",q);
    focus=answer.focus;
  }
});
test("missing records are named and never invented",async()=>{
  for(const [q,expected] of [["Which driver has the lowest fuel level?",/not recorded/],["What is today's total profit?",/costs are not recorded/],
    ["Show me the current traffic conditions in Pune.",/no live traffic feed/],["Why did the customer cancel PN-2101?",/is not cancelled/],["Compare today's performance with yesterday's.",/no records for yesterday/]]){
    const answer=await say(q);
    assert.equal(answer.status,"unknown",q);
    assert.match(answer.answer,expected,q);
  }
});
test("actions only return a proposal",async()=>{
  const one=await say("Assign the nearest available driver to PN-2101.");
  assert.deepEqual(one.offers.map(o=>[o.code,o.driverId]),[["PN-2101","drv-001"]]);
  assert.match(one.answer,/Nothing has been sent yet/);
  assert.match((await say("Cancel all overdue orders.")).answer,/Nothing was cancelled[\s\S]*PN-2110/);
  assert.deepEqual((await say("Reassign every delivery at risk of missing its deadline.")).offers.map(o=>o.code),["PN-2110"]);
});
test("reworded questions reach the same calculations",async()=>{
  assert.match((await say("What should I handle first?")).answer,/Handle these first/);
  assert.match((await say("Who turned down offers?")).answer,/Ravi Patil/);
  assert.match((await say("Do we have enough drivers in Kothrud?")).answer,/Kothrud (?:should have enough|may run short)/);
  assert.equal((await say("What is the capital of France?")).status,"unknown");
});
