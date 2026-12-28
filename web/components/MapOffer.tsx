"use client";
import {useState} from "react";
import {ThemedSelect} from "./Controls";
import {confirmAction} from "@/lib/confirmAction";
type Job={id:string;code?:string;pickupLabel?:string|null;deadline:string};
export function MapOffer({driver,orders,refresh}:{driver:string;orders:Job[];refresh:()=>void}){
  const [pick,setPick]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const order=orders.find(o=>o.id===pick);
  async function send(){
    if(!order||busy)return;
    setBusy(true);
    try{
      if(!await confirmAction("Offer "+order.code+" to "+driver+"?",(order.pickupLabel||"Pickup")+" · Due "+new Date(order.deadline).toLocaleString("en-IN")+". The driver has 30 seconds to accept.","Send offer"))return;
      const response=await fetch("/api/backend/dispatcher/orders/"+order.id+"/assign",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({driverId:driver,idempotencyKey:"map-"+driver+"-"+order.id+"-"+Date.now()})});
      const result=await response.json();
      setMessage(response.ok?"Offer sent":result.error||"No longer available");
      if(response.ok)setPick("");
      refresh();
    }catch{setMessage("Check the order before retrying.");refresh();}
    finally{setBusy(false);}
  }
  if(!orders.length)return null;
  return <div className="desk-offer">
    <ThemedSelect label="Order to offer" testId="map-order" compact value={order?.id??""} disabled={busy}
      options={[{value:"",label:"Choose order"},...orders.map(o=>({value:o.id,label:(o.code||o.id)+" · "+(o.pickupLabel||"Pickup")}))]}
      onChange={v=>{setPick(v);setMessage("");}}/>
    <button disabled={!order||busy} onClick={()=>void send()}>Send offer</button>
    {message&&<span role="status">{message}</span>}
  </div>;
}
