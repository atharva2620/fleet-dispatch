"use client";

import {useEffect,useRef,useState} from "react";
import {Button} from "./ui";

type Match={
  driverId:string; name:string; rank:number; roadKm:number; pickupEtaMin:number;
  slackMin:number|null; sameZone:boolean; zone:string|null; stale:boolean; quality:string;
};
type Ranking={
  eligibleCount:number; nearest:{driverId:string;distanceKm:number}|null;
  suggestions:Match[];
};
type Props={
  order:{id:string;code:string;pickupLabel:string;dropoffLabel:string};
  available:string[];
  sending:boolean;
  close:()=>void;
  send:(id:string)=>Promise<void>;
};

export function DriverPicker({order,available,sending,close,send}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [version,refresh]=useState(0);
  const [ranking,setRanking]=useState<Ranking>();
  const [choice,choose]=useState("");
  const [error,warn]=useState("");
  const [expired,expire]=useState(false);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    let active=true;
    let expiry:number;
    async function load(){
      try{
        const response=await fetch("/api/backend/dispatcher/orders/"+order.id+"/suggestions",{cache:"no-store",signal:controller.signal});
        const data=await response.json();
        if(!response.ok)throw Error(data.error||"Suggestions unavailable.");
        if(active){
          setRanking(data);
          expiry=window.setTimeout(()=>expire(true),30000);
        }
      }catch(e){
        if(active)warn(e instanceof Error&&!controller.signal.aborted?e.message:"Could not reach dispatch. Try again.");
      }finally{clearTimeout(timeout);}
    }
    void load();
    return ()=>{active=false;controller.abort();clearTimeout(timeout);clearTimeout(expiry);};
  },[order.id,version]);
  const selected=ranking?.suggestions.find(d=>d.driverId===choice&&available.includes(choice));
  const loading=!ranking&&!error;
  function reload(){choose("");warn("");expire(false);setRanking(undefined);refresh(v=>v+1);}
  return <dialog className="decision-dialog matches" ref={dialog} data-testid="driver-suggestions" aria-labelledby="match-title"
    onCancel={e=>{e.preventDefault();if(!sending)close();}}>
    <div className="match-head">
      <div><small>{order.code} · DRIVER SUGGESTIONS</small><h2 id="match-title">Choose a driver</h2></div>
      <button type="button" aria-label="Close suggestions" disabled={sending} onClick={close}>×</button>
    </div>
    <div className="match-route"><span>{order.pickupLabel}</span><span aria-hidden>→</span><span>{order.dropoffLabel}</span></div>
    <div className="match-meta"><span aria-live="polite">{loading?"Checking driver locations…":ranking?ranking.eligibleCount+" eligible · Ranked by pickup time, zone and GPS":"Suggestions unavailable"}</span>
      <button type="button" disabled={loading||sending} onClick={reload}>↻ Refresh</button></div>
    <div className="match-list" role="group" aria-label="Ranked drivers" aria-busy={loading}>
      {loading&&[1,2,3].map(i=><div key={i} className="match-loading"/>)}
      {ranking?.suggestions.map(d=>{
        const taken=!available.includes(d.driverId);
        const closest=ranking.nearest?.driverId===d.driverId;
        return <button key={d.driverId} type="button" data-testid={"suggestion-"+d.driverId} aria-pressed={choice===d.driverId}
          disabled={taken||sending||expired} className="match-choice" onClick={()=>choose(d.driverId)}>
          <span className="match-rank">{d.rank}</span>
          <span className="match-name"><strong>{d.name||d.driverId}</strong>
            {d.rank===1&&<em>Top pick</em>}
            <small>{d.driverId} · {d.zone||"Outside zones"}{d.sameZone?" · Pickup zone":""}</small></span>
          <span className="match-eta"><strong>{d.pickupEtaMin} min</strong><small>{d.roadKm.toFixed(1)} km by road</small></span>
          <span className="match-facts">
            {taken?<b>Unavailable</b>:<>
              {closest&&<span>Nearest</span>}
              {d.stale?<b>Stale GPS</b>:d.quality==="good"?<span>Good GPS</span>:<b>Weak GPS</b>}
              {d.slackMin!==null&&(d.slackMin<0?<b>~{Math.abs(d.slackMin)} min late</b>:<span>{d.slackMin} min to spare</span>)}
            </>}
          </span>
        </button>;
      })}
      {ranking&&!ranking.suggestions.length&&<p>No free drivers with a GPS position. Refresh or choose manually.</p>}
    </div>
    {ranking?.nearest&&!ranking.suggestions.some(d=>d.driverId===ranking.nearest?.driverId)&&<small>Nearest by straight line · {ranking.nearest.driverId} ({ranking.nearest.distanceKm.toFixed(1)} km)</small>}
    {error&&<div role="alert">{error}</div>}
    <footer><span aria-live="polite">{expired?"Locations may have changed. Refresh to continue.":selected?selected.name+" has 30 seconds to accept.":"Select a driver to send a 30-second offer."}</span>
      <Button type="button" data-testid={"confirm-"+choice} disabled={!selected||expired||sending} onClick={()=>{if(selected)void send(selected.driverId).catch(e=>{warn(e.message);expire(true);});}}>{sending?"Sending…":"Send offer"}</Button>
    </footer>
  </dialog>;
}
