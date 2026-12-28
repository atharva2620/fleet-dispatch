import { nodes, stops, routes, mulberry32 } from "./roads.mjs";
import { predictRoadKm } from "../dist/roadModel.js";
import assert from "node:assert/strict";
import { dispatchScore, haversineKm } from "../dist/suggest.js";
const SEED = Number(process.env.SIMULATOR_SEED || 2026);
const ORDER_COUNT = 30;

const rand = mulberry32(SEED);
const pick = list => list[Math.floor(rand()*list.length)];
assert(stops.length > 100);
function zone([lat,lng]) {
  if (lng <= 73.83) return lat >= 18.56 ? "Hinjewadi" : "Kothrud";
  if (lat <= 18.52) return "Hadapsar";
  if (lng >= 73.9) return "Kharadi";
  return lat >= 18.56 ? "Baner" : "Shivajinagar";
}
const drivers = Array.from({length:50}, (_,id)=>({
  id, position:pick(stops), stale:rand()<0.04, quality:rand()<0.05?"poor":"good"
}));
const orders = Array.from({length:ORDER_COUNT},()=>{
  const pickup = pick(stops);
  const distances = routes(pickup);
  const drop = pick(stops.filter(i=>distances[i]>=500 && distances[i]<=5000));
  assert(drop !== undefined);
  return {pickup,drop,distances,deadline:8+Math.floor(rand()*40)};
});
const km = (a,b)=>haversineKm(...nodes[a],...nodes[b]);
const minutes = distance=>Math.max(1,Math.round(distance*60/22));
function replay(useScore) {
  const free = new Set(drivers);
  let onTime=0, meters=0;
  const picks=[];
  for (const {pickup,drop,distances,deadline} of orders) {
    const ranked = [...free].map(driver=>{
      const distance=km(driver.position,pickup);
      const road=predictRoadKm(...nodes[driver.position],...nodes[pickup]);
      const slack=deadline-minutes(road)-minutes(km(pickup,drop));
      const score=dispatchScore(road,zone(nodes[driver.position])===zone(nodes[pickup]),driver,slack);
      return {driver,distance,score};
    }).sort((a,b)=>(useScore ? b.score-a.score : 0) || a.distance-b.distance || a.driver.id-b.driver.id);
    const {driver}=ranked[0];
    free.delete(driver);
    picks.push(driver.id);
    const trip=distances[driver.position]+distances[drop];
    meters+=trip;
    if (trip*60/22000 <= deadline) onTime++;
  }
  assert.equal(new Set(picks).size, ORDER_COUNT);
  return {onTime,distanceKm:Number((meters/1000).toFixed(3))};
}
console.log(JSON.stringify({seed:SEED,orders:ORDER_COUNT,drivers:drivers.length,suggestions:replay(true),nearest:replay(false)},null,2));
