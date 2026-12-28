import {useState} from "react";
import "./orders.css";

export type Shipment={quantity:number;weight:number;unitPrice:number;fare:number;payment:string;phone:string;notes:string};
export const money=(n:number)=>n.toLocaleString("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2});
export function Bill({s}:{s:Shipment}){
  const value=Math.round(s.quantity*s.unitPrice*100)/100;
  return <div className="bill">
    <div><span>{s.quantity} × {money(s.unitPrice)} · {s.weight} kg</span><b>{money(value)}</b></div>
    <div><span>Delivery fare</span><b>{money(s.fare)}</b></div>
    <div><strong>{s.payment==="Prepaid"?"Prepaid":"Collect on delivery"}</strong><strong>{money(value+s.fare)}</strong></div>
  </div>;
}
export function Photo({label,value,set,busy}:{label:string;value:string;set:(v:string)=>void;busy:(v:boolean)=>void}){
  const [error,warn]=useState("");
  async function select(file:File){
    busy(true);warn("");
    try{
      if(file.size>10000000||!["image/jpeg","image/png","image/webp"].includes(file.type))throw Error();
      const image=await createImageBitmap(file);
      const c=document.createElement("canvas"),scale=Math.min(1,960/Math.max(image.width,image.height));
      c.width=Math.max(1,image.width*scale);c.height=Math.max(1,image.height*scale);
      c.getContext("2d")!.drawImage(image,0,0,c.width,c.height);image.close();
      const jpeg=c.toDataURL("image/jpeg",.75);
      if(jpeg.length>700000)throw Error();
      set(jpeg);
    }catch{warn("Choose a smaller JPG, PNG or WebP under 10 MB.");}finally{busy(false);}
  }
  return <div className="order-photo">{value?<><Preview src={value} label={label}/><button type="button" onClick={()=>set("")}>Remove</button></>:<label>＋ {label} · optional<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void select(f);e.target.value="";}}/></label>}{error&&<span role="alert">{error}</span>}</div>;
}
export function Preview({src,label}:{src:string;label:string}){
  return <details className="parcel-image"><summary>{label} · View photo</summary>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img alt={label} src={src} style={{width:"100%",maxHeight:360,objectFit:"contain"}}/></details>;
}
