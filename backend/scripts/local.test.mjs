import test from "node:test";
import assert from "node:assert/strict";
import { localRulesAnswer } from "../dist/copilot.js";
import { structureTranscript } from "../dist/voice.js";
import { assertCitedIds } from "../dist/facts.js";
import { dispatchScore } from "../dist/suggest.js";
const pack={zones:[{id:"zone-baner",name:"Baner"}],orders:[],drivers:[],ids:{zones:["zone-baner"],drivers:[],orders:[]}};
test("unknown locations never fall through to a whole-fleet deadline answer",()=>{
  for (const zone of ["North Zone","zone-notreal"]) assert.equal(localRulesAnswer(pack,"Which drivers in "+zone+" will miss a deadline?").status,"unknown");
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
  const snapshot={...pack,drivers:[{id:"drv-001",stale:true,zoneId:"zone-baner"},{id:"drv-002",stale:false,zoneId:"zone-baner"}],orders:[{zoneId:"zone-other",status:"created"}]};
  const result=await answerCopilot(snapshot,"Board summary in Baner");
  assert.match(result.answer,/0 open orders, 0 late, and 1 free driver/);
  assert.equal((await answerCopilot(snapshot,"How many drivers are free in Atlantis?")).status,"unknown");
});
test("incident duration is never silently invented",()=>{
  assert.equal(structureTranscript("Traffic delay near Kharadi").delayMinutes,0);
  assert.equal(structureTranscript("Puncture in Baner, delayed 15 minutes").type,"incident");
});
