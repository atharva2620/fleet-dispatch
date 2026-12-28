import assert from "node:assert/strict";
import sharp from "sharp";
const base=process.env.BACKEND_URL||"http://127.0.0.1:4000";
async function session(username,password){
  let cookie="";
  async function request(path,body,status){
    const res=await fetch(base+path,{method:body?"POST":"GET",headers:{cookie,"content-type":"application/json"},body:JSON.stringify(body)});
    if(res.headers.has("set-cookie"))cookie=res.headers.get("set-cookie").split(";")[0];
    const result=await res.json();
    assert(status?res.status===status:res.ok,JSON.stringify(result).slice(0,160));
    return result;
  }
  await request("/auth/login",{username,password});
  return request;
}
const desk=await session("dispatcher","Dispatch!2026"),driver=await session("driver","Driver!2026");
const photo="data:image/jpeg;base64,"+(await sharp({create:{width:10,height:10,channels:3,background:"red"}}).jpeg().toBuffer()).toString("base64");
const path="/dispatcher/orders";
const shipment={phone:"",payment:"Prepaid",weight:2,quantity:3,unitPrice:199.99,fare:49,notes:"Reception"};
const body={idempotencyKey:"book-"+Date.now(),shipment,photo,title:"Book sets",merchant:"Book store",customerName:"Demo recipient",pickupLabel:"FC Road",dropoffLabel:"JM Road",pickupLat:18.52,pickupLng:73.85,dropoffLat:18.53,dropoffLng:73.84,deadline:new Date(Date.now()+3600000).toISOString()};
await desk(path,{...body,shipment:{...shipment,quantity:-1}},400);
await desk(path,{...body,photo:"not a photo"},400);
const {order}=await desk(path,body,201);
const read=async()=> (await desk(path+"?page=1&q="+order.id)).orders[0];
const url=path+"/"+order.id;
const edit={...body,version:order.updatedAt,shipment:{...shipment,quantity:4},dropoffLabel:"JM Road, Gate 2"};
await desk(url+"/edit",edit);
await desk(url+"/edit",edit,409);
assert.equal((await read()).shipment.quantity,4);
assert.equal((await desk(url+"/photos")).package,photo);
const driverId="drv-020";
await driver("/driver/bind",{driverId});
const account="/driver/account";
const change=(values,status)=>driver(account,{expectedDriverId:driverId,...values},status);
const original=(await driver(account)).profile;
await change({action:"availability",paused:true});
assert.equal((await desk("/dispatcher/facts")).drivers.find(d=>d.id===driverId).paused,true);
await desk(url+"/assign",{driverId,idempotencyKey:"paused-"+order.id},409);
await change({action:"availability",paused:false});
await desk(url+"/assign",{driverId,idempotencyKey:"stale-"+order.id,version:order.updatedAt},409);
await desk(url+"/assign",{driverId,idempotencyKey:"assignment-"+order.id,version:(await read()).updatedAt});
assert.equal((await read()).vehicle,original.plate);
await change({action:"vehicle",kind:"Van",plate:"MH 12 ZZ 4321"},409);
await change({action:"availability",paused:true},409);
await desk(url+"/edit",{...edit,version:(await read()).updatedAt},409);
const {offer}=await driver("/driver/offer");
assert.equal((await driver("/driver/offer/"+offer.id+"/photo")).photo,undefined);
await driver("/driver/offer/"+offer.id,{decision:"accepted"});
assert.equal((await driver("/driver/offer/"+offer.id+"/photo")).photo,photo);
assert.equal((await driver("/driver/offer")).offer.shipment.quantity,4);
for(const status of ["picked_up","delivered"])await driver("/driver/orders/"+order.id+"/status",{status,proof:status==="delivered"?photo:null});
assert.equal((await desk(url+"/photos")).proof,photo);
console.log("Booking, validation, edits, assignment lock, driver, vehicle and both photos passed");

const saved=(await driver(account)).trips.find(t=>t.id===order.id);
assert.equal(saved.fare,49);
assert.equal(saved.proof,true);
assert.equal(saved.plate,original.plate);
await change({action:"vehicle",kind:"Van",plate:"MH 12 FD 1001"},409);
try{
  await change({action:"vehicle",kind:"Van",model:"Demo",plate:"MH 12 ZZ 4321"});
  await change({action:"profile",name:"Trip Tester",contact:""});
  assert.equal((await driver(account)).profile.name,"Trip Tester");
  assert.equal((await driver(account)).profile.plate,"MH 12 ZZ 4321");
  assert.equal((await read()).vehicle,original.plate);
}finally{
  await change({action:"vehicle",kind:original.kind,model:original.model,plate:original.plate});
  await change({action:"profile",name:original.name,contact:original.contact});
}
await driver("/driver/bind",{driverId:"drv-003"});
assert.equal((await driver(account)).trips.some(t=>t.id===order.id),false);
console.log("Driver profile, availability, registration, vehicle lock, trip history and isolation passed");
