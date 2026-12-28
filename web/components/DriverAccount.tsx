"use client";

import {useEffect,useState} from "react";
import {Button,Field} from "./ui";
import {money} from "./Shipment";
import {NavIcon} from "./NavIcons";
import {ThemedSelect} from "./Controls";
import {confirmAction} from "@/lib/confirmAction";

export type Section="profile"|"history"|"vehicle";
type Profile={
  id:string;name:string;contact:string;plate:string;kind:string;model:string;paused:boolean;active:boolean;
  deliveries:number;punctual:number;today:number;fees:number;reports:number;declined:number;missed:number;
};
type Trip={
  id:string;code:string;title:string;at:string;deadline:string;status:string;plate:string;
  pickup:string;drop:string;quantity:number;fare:number|null;payment:string;total:number|null;proof:boolean;
};
type Props={current?:{code:string;title:string;status:string};screen:Section;driverId:string;locked:boolean;change:()=>void;go:(id:Section|"settings"|"driver")=>void;
  saved:(driver:Profile)=>void};

function date(t:string){
  return new Date(t).toLocaleString("en-IN",{day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"});
}
function History({profile:p,trips,go,current}:{current?:Props["current"];profile:Profile;trips:Trip[];go:Props["go"]}){
  const [filter,tab]=useState("all"),[q,search]=useState(""),[limit,more]=useState(10);
  const rows=trips.filter(t=>(filter==="all"||filter===t.status)&&[t.code,t.title,t.pickup,t.drop,t.plate].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <div className="driver-summary">
      <span>Completed trips · All time</span><strong>{p.deliveries}</strong>
      <div><span>On time <b>{p.punctual}</b></span><span>Delivery fees <b>{money(p.fees)}</b></span></div>
    </div>
    {current&&filter==="all"&&!q&&<div className="account-block account-links"><button onClick={()=>go("driver")}>{current.code} · {current.title}<span>{current.status==="offered"?"Offer":"Active"} ›</span></button></div>}
    <input type="search" aria-label="Search trips" placeholder="Search order or address" value={q} onChange={e=>{search(e.target.value);more(10);}}/>
    <div className="history-tabs">{[["all","All"],["delivered","Delivered"],["rejected","Declined"],["expired","Missed"]].map(([id,label])=>
      <button key={id} aria-pressed={filter===id} onClick={()=>{tab(id);more(10);}}>{label}</button>)}</div>
    {!rows.length&&<div className="account-block"><h2>{trips.length?"No matching trips":"No past trips yet"}</h2>
      <p>{trips.length?"Try another filter or order number.":"Completed deliveries and declined or missed offers appear here."}</p>
      {!trips.length&&!current&&<Button onClick={()=>go("driver")}>View my job</Button>}</div>}
    {rows.slice(0,limit).map(t=>t.status==="delivered"?<details className="account-block trip-receipt" key={t.id}>
      <summary><span><b>{t.code}</b> · Delivered</span><time>{date(t.at)}</time><strong>{t.title}</strong>
      <span>{t.pickup} → {t.drop}</span><span className="receipt-open">Trip details</span></summary>
      <dl><div><dt>Deadline</dt><dd>{date(t.deadline)}</dd></div>
        <div><dt>Delivery</dt><dd>{Date.parse(t.at)<=Date.parse(t.deadline)?"On time":"Late"}</dd></div>
        {t.plate&&<div><dt>Vehicle</dt><dd>{t.plate}</dd></div>}
        {t.quantity!=null&&<div><dt>Quantity</dt><dd>{t.quantity}</dd></div>}
        {t.fare!=null&&<div><dt>Delivery fee</dt><dd>{money(t.fare)}</dd></div>}
        {t.total!=null&&<div><dt>{t.payment}</dt><dd>{money(t.total)}</dd></div>}
        <div><dt>Photo proof</dt><dd>{t.proof?"Attached":"None"}</dd></div>
      </dl>
    </details>:<div className="account-block" key={t.id}><b>{t.code} · {t.status==="expired"?"Missed":"Declined"}</b><time>{date(t.at)}</time></div>)}
    {limit<rows.length&&<Button tone="ghost" onClick={()=>more(limit+10)}>Show more trips</Button>}
  </>;
}

export function DriverAccount({driverId,screen,go,change,locked,saved,current}:Props){
  const [data,update]=useState<{profile:Profile;trips:Trip[]}>(),[draft,edit]=useState<Profile>();
  const [error,warn]=useState(""),[busy,wait]=useState(false),[retry,load]=useState(0);
  const [message,notify]=useState("");
  useEffect(()=>{
    let active=true;
    fetch("/api/backend/driver/account",{cache:"no-store"}).then(async r=>{
      const result=await r.json();
      if(!r.ok||result.profile?.id!==driverId)throw Error();
      if(active){update(result);warn("");}
    }).catch(()=>{if(active)warn("Could not load this driver. Check your connection and try again.");});
    return ()=>{active=false;};
  },[driverId,retry]);
  if(!data)return <section className="driver-account">{error?<><p role="alert">{error}</p><Button onClick={()=>load(n=>n+1)}>Retry</Button></>:<p role="status">Loading driver details…</p>}</section>;
  const p=data.profile;
  const blocked=locked||p.active;
  async function save(action:string){
    if(busy)return;
    if(action==="availability"&&!await confirmAction(p.paused?"Resume offers?":"Pause new offers?",p.paused?"Dispatch can assign this vehicle again.":"Dispatch will see this vehicle as unavailable until you resume.",p.paused?"Resume":"Pause"))return;
    wait(true);warn("");notify("");
    try{
      const res=await fetch("/api/backend/driver/account",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({expectedDriverId:driverId,action,name:draft?.name,contact:draft?.contact,kind:draft?.kind,
          model:draft?.model,plate:draft?.plate,paused:!p.paused})});
      const result=await res.json();
      if(!res.ok){warn(result.error||"Update failed.");return;}
      update({profile:result.profile,trips:data!.trips});saved(result.profile);edit(undefined);
      notify(action==="availability"?(p.paused?"Offers resumed.":"Offers paused."):"Changes saved.");
    }catch{warn("Could not save. Check your connection and retry.");}
    finally{wait(false);}
  }
  const availability=p.paused?"On break":current?.status==="offered"?"New offer":current?"On a job":blocked?"Sync pending":"Available";
  return <section className="driver-account">
    <div className="account-heading"><h1>{screen==="history"?"Order history":screen==="vehicle"?"My vehicle":"My profile"}</h1>
      {screen!=="history"&&<span className={p.paused?"on-break":""}>{availability}</span>}</div>
    {screen==="history"?<History current={current} profile={p} trips={data.trips} go={go}/>:<>
      {screen==="profile"?<>
        <div className="account-identity"><div>{p.name.split(" ").map(w=>w[0]).slice(0,2).join("")}</div>
          <h2>{p.name}</h2><span>{p.id} · Pune</span>{p.contact&&<span>{p.contact}</span>}
          {!draft&&<button onClick={()=>{edit(p);notify("");}}>Edit profile</button>}</div>
        {!draft&&<>
          <div className="driver-stats"><div><strong>{p.today}</strong>Today</div><div><strong>{p.deliveries}</strong>Delivered</div><div><strong>{p.deliveries?Math.round(100*p.punctual/p.deliveries)+"%":"—"}</strong>On time</div></div>
          <div className="account-block account-links">
            <button onClick={()=>go("history")}><NavIcon name="orders"/>Order history <span>{p.deliveries} delivered ›</span></button>
            <button onClick={()=>go("vehicle")}><NavIcon name="fleet"/>My vehicle <span>{p.plate} ›</span></button>
            <button onClick={()=>go("settings")}><NavIcon name="settings"/>Settings & sign out<span>›</span></button>
          </div>
        </>}
      </>:<>
        <div className="driver-summary vehicle-summary"><NavIcon name="fleet"/><span>{p.kind}</span><strong>{p.model||"Fleet vehicle"}</strong><b>{p.plate}</b></div>
        {!draft&&<>
          <div className="account-block"><h2>Job availability</h2>
            <p>{blocked?"Finish the job and sync pending updates before changing this vehicle.":p.paused?"New assignments are paused for this vehicle.":"You can receive new offers from dispatch."}</p>
            <Button disabled={blocked||busy} tone={p.paused?"primary":"ghost"} onClick={()=>save("availability")}>{p.paused?"Resume offers":"Take a break"}</Button>
          </div>
          <div className="account-block account-links">
            <button disabled={blocked||busy} onClick={()=>{edit(p);notify("");}}>Edit vehicle details <span>›</span></button>
            <button disabled={blocked||busy} onClick={change}>Switch simulated driver <span>{p.id} ›</span></button>
          </div>
          {blocked&&<Button onClick={()=>go("driver")}>Return to my job</Button>}
        </>}
      </>}
      {draft&&<form className="account-block" onSubmit={e=>{e.preventDefault();void save(screen);}}>
        {screen==="profile"?<>
          <Field required minLength={2} maxLength={60} label="Driver name" value={draft.name} onChange={e=>edit({...draft,name:e.target.value})}/>
          <Field type="tel" label="Mobile number · optional" placeholder="+91" value={draft.contact} onChange={e=>edit({...draft,contact:e.target.value})}/>
        </>:<>
          <ThemedSelect label="Vehicle type" value={draft.kind} onChange={kind=>edit({...draft,kind})} options={["Motorbike","Scooter","Cargo auto","Van","Mini truck"].map(value=>({value,label:value}))}/>
          <Field label="Make and model" maxLength={60} placeholder="e.g. Honda Activa" value={draft.model} onChange={e=>edit({...draft,model:e.target.value})}/>
          <Field required label="Registration number" value={draft.plate} onChange={e=>edit({...draft,plate:e.target.value.toUpperCase()})}/>
        </>}
        <Button type="submit" disabled={busy}>{busy?"Saving…":"Save changes"}</Button>
        <Button type="button" tone="ghost" disabled={busy} onClick={()=>{edit(undefined);warn("");}}>Cancel</Button>
      </form>}
      {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    </>}
  </section>;
}
