"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {Button,Field} from "./ui";
import {ThemedSelect} from "./Controls";
import {Bill,Photo,type Shipment} from "./Shipment";
import stops from "@/lib/stops.json";

type Stop={lat:number;lng:number;label:string};
type Booking={id:string;code:string;title:string;merchant:string;customerName:string;shipment?:Shipment;updatedAt:string;deadline:string;pickupLat:number;pickupLng:number;dropoffLat:number;dropoffLng:number;pickupLabel:string;dropoffLabel:string};
function Pin({point,move}:{point:Stop;move:(p:Stop)=>void}){
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let disposed=false,remove=()=>{};
    void Promise.all([import("leaflet"),import("leaflet/dist/leaflet.css")]).then(([L])=>{
      if(disposed)return;
      const map=L.map(root.current!).setView([point.lat||18.52,point.lng||73.85],point.lat?16:11);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:"© OpenStreetMap contributors"}).addTo(map);
      if(point.lat)L.circleMarker(point,{radius:8,fillOpacity:1,color:"#d91d3f"}).addTo(map);
      map.on("click",({latlng})=>move({...point,lat:+latlng.lat.toFixed(6),lng:+latlng.lng.toFixed(6)}));
      remove=()=>map.remove();
    });
    return ()=>{disposed=true;remove();};
  },[point,move]);
  return <div ref={root} style={{height:195,borderRadius:10}}/>;
}
function StopField({name,point,move}:{name:string;point:Stop;move:(p:Stop)=>void}){
  const [map,show]=useState(false);
  return <div className="stop-field">
    <ThemedSelect label={name+" · Pune"} value={String(stops.findIndex(p=>p.lat===point.lat&&p.lng===point.lng))}
      options={[{value:"-1",label:"Custom map pin"},...stops.map((p,i)=>({value:String(i),label:p.label}))]}
      onChange={v=>{move(stops[+v]||{label:"",lat:0,lng:0});show(v==="-1");}}/>
    <Field label={name+" address"} placeholder="Building, street, area, PIN code" required maxLength={240} value={point.label} onChange={e=>move({...point,label:e.target.value})}/>
    <button type="button" className="pin-link" onClick={()=>show(!map)}>{map?"Hide map":point.lat?"Check or move pin":"Place pin on map"}</button>
    {map&&<Pin point={point} move={move}/>}
  </div>;
}
export function NewOrderDialog({onDismiss,onCreated,order,photo=""}:{onDismiss:()=>void;onCreated:(id:string)=>void;order?:Booking;photo?:string}){
  const ref=useRef<HTMLDialogElement>(null), retry=useRef({body:"",key:""});
  const [pickup,from]=useState<Stop>(order?{lat:order.pickupLat,lng:order.pickupLng,label:order.pickupLabel}:{label:"",lat:0,lng:0});
  const [drop,to]=useState<Stop>(order?{lat:order.dropoffLat,lng:order.dropoffLng,label:order.dropoffLabel}:{label:"",lat:0,lng:0});
  const [image,setImage]=useState(photo),[busy,wait]=useState(false),[reading,read]=useState(false),[error,warn]=useState("");
  const [review,check]=useState(false);
  const [payment,pay]=useState(order?.shipment?.payment||"Prepaid");
  const [fields,update]=useState(()=>({
    title:order?.title||"",merchant:order?.merchant||"",customerName:order?.customerName||"",phone:order?.shipment?.phone||"",
    quantity:String(order?.shipment?.quantity??1),weight:String(order?.shipment?.weight??""),unitPrice:String(order?.shipment?.unitPrice??""),fare:String(order?.shipment?.fare??""),
    notes:order?.shipment?.notes||"",deadline:new Date((order?Date.parse(order.deadline):Date.now()+10800000)+19800000).toISOString().slice(0,16)
  }));
  const field=(k:keyof typeof fields,label:string,placeholder="",type="text")=><Field label={label} type={type} required={k!=="notes"&&k!=="phone"} maxLength={k==="notes"?350:150} placeholder={placeholder} value={fields[k]} min={type==="number"?(k==="quantity"?1:k==="weight"?.01:0):undefined} step={k==="quantity"?1:.01} onChange={e=>update({...fields,[k]:e.target.value})}/>;
  const shipment={payment,quantity:+fields.quantity,unitPrice:+fields.unitPrice,weight:+fields.weight,fare:+fields.fare,notes:fields.notes,phone:fields.phone.replace(/[\s-]/g,"")};
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
  async function submit(e:FormEvent){
    e.preventDefault();if(busy||reading)return;
    const due=new Date(fields.deadline+"+05:30");
    if(!pickup.lat||!drop.lat||pickup.lat===drop.lat&&pickup.lng===drop.lng)return warn("Choose two distinct stops or place their pins on the map.");
    if(shipment.phone&&!/^(\+91)?[6-9]\d{9}$/.test(shipment.phone))return warn("Enter a 10-digit Indian mobile number.");
    if(!(due.getTime()>Date.now()))return warn("Choose a future deadline in IST.");
    warn("");if(!review){check(true);ref.current?.scrollTo(0,0);return;}
    const body=JSON.stringify({title:fields.title,merchant:fields.merchant,customerName:fields.customerName,deadline:due.toISOString(),shipment,photo:image,version:order?.updatedAt,
      pickupLat:pickup.lat,pickupLng:pickup.lng,pickupLabel:pickup.label,dropoffLat:drop.lat,dropoffLng:drop.lng,dropoffLabel:drop.label});
    if(body!==retry.current.body)retry.current={body,key:"booking-"+Date.now()+"-"+Math.random()};
    wait(true);
    try{
      const response=await fetch("/api/backend/dispatcher/orders"+(order?"/"+order.id+"/edit":""),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...JSON.parse(body),idempotencyKey:retry.current.key})});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||"Save failed.");
      onCreated(result.order.id);
    }catch(e){warn(e instanceof Error?e.message:"Check connection.");wait(false);}
  }
  return <dialog className="decision-dialog booking" ref={ref} onCancel={e=>{e.preventDefault();if(!busy)onDismiss();}} aria-labelledby="booking-title">
    <form onSubmit={submit}><h2 id="booking-title">{review?"Review booking":order?"Edit "+order.code:"Create order"}</h2>
    {review?<div className="booking-review"><h3>{fields.title}</h3>
      <div className="journey"><div>{fields.merchant}<small>{pickup.label}</small></div><div>{fields.customerName} {shipment.phone}<small>{drop.label}</small></div></div>
      <p>Deliver by {fields.deadline.replace("T"," ")} IST · Check both map pins before dispatch.</p>
      {fields.notes}<Bill s={shipment}/></div>:<>
      <div className="book-grid"><StopField name="Pickup" point={pickup} move={from}/><StopField name="Drop-off" point={drop} move={to}/>
      {field("merchant","Sender / store")}{field("customerName","Recipient")}{field("phone","Recipient mobile · optional","+91","tel")}{field("deadline","Deliver by · IST","","datetime-local")}</div>
      <h3>Goods & charges</h3>
      <div className="book-grid">{field("title","Package description","e.g. Office lunch boxes")}{field("notes","Driver instructions · optional","Gate, floor or handling notes")}
      {field("quantity","Quantity","","number")}{field("weight","Total weight (kg)","","number")}{field("unitPrice","Unit price (₹)","","number")}{field("fare","Delivery fare (₹)","","number")}
      <ThemedSelect label="Payment" value={payment} onChange={pay} options={["Prepaid","Cash on delivery"].map(value=>({value,label:value}))}/>
      <Photo label="Package photo" value={image} set={setImage} busy={read}/></div>
      <Bill s={shipment}/></>}
      {error&&<div role="alert">{error}</div>}
      <footer><Button type="button" tone="ghost" disabled={busy} onClick={()=>review?check(false):onDismiss()}>{review?"Back":"Cancel"}</Button>
      <Button type="submit" disabled={busy||reading} data-testid="create-order">{busy?"Saving…":review?order?"Save changes":"Create order":"Review booking"}</Button></footer>
    </form></dialog>;
}
