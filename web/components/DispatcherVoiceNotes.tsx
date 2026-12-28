"use client";

import {useEffect,useRef,useState} from "react";
import {usePreferences} from "./Preferences";
import {Button,EmptyState,Pager} from "./ui";
import "./reports.css";

export type Report={
  id:string;driverId:string;driverName:string;transcript:string;type:string;location:string;
  delayMinutes:number;source:string;createdAt:string;reviewedAt:string|null;reviewedBy:string|null;
  playable:boolean;impact:{id:string;code:string;before:number;after:number}[];
};
type Inbox={notes:Report[];total:number;totalPages:number;page:number;all_count:number;unread:number;changed:number};
const kinds:Record<string,string>={note:"Update",incident:"Incident",delay:"Delay",location:"Location"};
const base="/api/backend/dispatcher/voice-notes";
function when(date:string){
  return new Date(date).toLocaleString("en-IN",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"});
}
function Recording({id}:{id:string}){
  const [url,set]=useState(""),[state,status]=useState("Play recording");
  async function load(){
    status("Loading…");
    try{
      const r=await fetch(base+"/"+id+"/audio",{cache:"no-store"});
      if(!r.ok)throw Error();
      set("data:audio/wav;base64,"+(await r.json()).audio);
    }catch{status("Retry recording");}
  }
  return url?<audio controls autoPlay src={url}/>:<button className="report-link" disabled={state==="Loading…"} onClick={load}>▷ {state}</button>;
}

export function DispatcherVoiceNotes({openOrder}:{openOrder:(id:string)=>void}){
  const {tx}=usePreferences();
  const [data,update]=useState<Inbox>(),[filter,tab]=useState("all"),[page,paginate]=useState(1);
  const [q,search]=useState(""),[selected,select]=useState(""),[revision,reload]=useState(0);
  const [failure,fail]=useState(""),[busy,mark]=useState(false),[error,warn]=useState("");
  const detail=useRef<HTMLElement>(null);
  useEffect(()=>{
    let active=true,timer:number;
    const controller=new AbortController();
    async function load(){
      try{
        const params=new URLSearchParams({page:String(page),pageSize:"7",filter,q});
        const res=await fetch(base+"?"+params,{cache:"no-store",signal:controller.signal});
        if(res.status===401)window.dispatchEvent(new Event("fleet:unauthorized"));
        if(!res.ok)throw Error();
        const next:Inbox=await res.json();
        if(active){update(next);fail("");if(next.page!==page)paginate(next.page);}
      }catch{if(active)fail("Could not refresh reports. Showing the last available data.");}
      finally{if(active)timer=window.setTimeout(load,3000);}
    }
    timer=window.setTimeout(load,q?200:0);
    return ()=>{active=false;controller.abort();clearTimeout(timer);};
  },[page,filter,q,revision]);
  const current=data?.notes.find(n=>n.id===selected)??data?.notes[0];
  function reset(){paginate(1);select("");warn("");}
  async function review(id:string){
    mark(true);warn("");
    try{
      const r=await fetch(base+"/"+id+"/review",{method:"POST"});
      if(!r.ok)throw Error();
      reload(n=>n+1);
    }catch{warn("Review could not be saved. Try again.");}finally{mark(false);}
  }
  const filters=[["all",tx("filterAll")],["unread","Needs review"],["changed","ETA changed"],["delay","Delays"],["incident",tx("voiceIncident")],["audio","Audio"],["typed","Typed"]];
  return <div className="reports" data-testid="dispatcher-voice-notes">
    <div className="report-top"><h1>{tx("voiceInbox")}</h1>
      <button type="button" className="report-link" onClick={()=>reload(v=>v+1)}>↻ Refresh</button></div>
    <div className="report-kpis">{[["all","Reports",data?.all_count],["unread","Needs review",data?.unread],["changed","Reports changing ETAs",data?.changed]].map(([key,label,n])=>
      <button key={key} aria-pressed={key===filter} onClick={()=>{reset();tab(String(key));search("");}}><strong>{n??"—"}</strong>{label}</button>)}</div>
    {failure&&<p role="alert">{failure}</p>}
    <div className="report-layout">
      <section className="report-feed">
        <input type="search" aria-label="Search reports" placeholder="Search driver, order, place or transcript" value={q} maxLength={120} onChange={e=>{reset();search(e.target.value);}}/>
        <div className="report-tabs">{filters.map(([id,label])=><button key={id} aria-pressed={filter===id} onClick={()=>{reset();tab(id);}}>{label}</button>)}</div>
        {!data&&!failure&&<div role="status" className="report-loading">Loading driver reports…</div>}
        {data&&!current&&<EmptyState title="No matching reports" body="Try a different filter or clear the search."/>}
        <div className="report-rows">
        {data?.notes.map(n=><button key={n.id} className="report-row" data-testid={"voice-note-"+n.id} aria-pressed={n.id===current?.id}
          onClick={e=>{select(n.id);warn("");if(e.currentTarget.closest(".reports")!.clientWidth<850)detail.current?.scrollIntoView({block:"start"});}}>
          <span className={"report-avatar "+(!n.reviewedAt?"pending-review":"")}>{n.driverName.split(" ").map(w=>w[0]).slice(0,2).join("")}</span>
          <span className="report-line"><b>{n.driverName}</b><time>{when(n.createdAt)}</time></span>
          <span className="report-excerpt">{n.transcript}</span>
          <span className="report-line"><span className={"report-tag "+n.type}>{kinds[n.type]}</span>
          {n.location!=="unknown"&&<span>{n.location}</span>}<span>{n.source==="audio"?"Audio":"Typed"}</span>
          {n.delayMinutes>0&&<strong>+{n.delayMinutes} min</strong>}</span></button>)}
        </div>
        {data&&data.total>0&&<Pager page={data.page} totalPages={data.totalPages} total={data.total} onPage={p=>{select("");paginate(p);}} testId="voice-pager"/>}
      </section>
      <section ref={detail} className="report-detail">
        {current?<><div className="report-top"><h2>{current.driverName}</h2><span className={"report-tag "+current.type}>{kinds[current.type]}</span></div>
          <small>{current.driverId} · {when(current.createdAt)} IST</small>
          <h3>{current.source==="audio"?"Voice transcript":"Typed report"}</h3>
          <blockquote>{current.transcript}</blockquote>
          {current.playable&&<Recording key={current.id} id={current.id}/>}
          <dl><div><dt>Location</dt><dd>{current.location==="unknown"?"Not identified":current.location}</dd></div>
            <div><dt>Expected delay</dt><dd>{current.delayMinutes?current.delayMinutes+" min":"Not reported"}</dd></div></dl>
          <h3>Delivery impact</h3>
          {current.impact.map(o=><button key={o.id} className="impact-row" onClick={()=>openOrder(o.id)}>
            <b>{o.code||o.id}</b><span>{o.before} → {o.after} min</span><span aria-hidden>↗</span></button>)}
          {current.impact.length?<p>ETA at the time of this report. Select an order for its latest status.</p>:
            <p>{current.id.startsWith("vn-demo-")?"Sample report · No ETA history recorded.":current.delayMinutes?"No matching active delivery. No ETA changed.":"No delay applied to orders."}</p>}
          {error&&<p role="alert">{error}</p>}
          {current.reviewedAt?<small>✓ Reviewed by {current.reviewedBy} · {when(current.reviewedAt)}</small>:
            <Button disabled={busy} onClick={()=>review(current.id)}>{busy?"Saving…":"Mark reviewed"}</Button>}
        </>:<p>Choose a report to see its delivery impact.</p>}
      </section>
    </div>
  </div>;
}
