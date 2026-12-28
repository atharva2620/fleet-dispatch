"use client";

import {useEffect,useRef,useState} from "react";
import {SwipeAction} from "./SwipeAction";
import {DriverTripMap} from "./DriverTripMap";
import {placeLabel} from "@/lib/places";
import type {Offer} from "./DriverFlow";

type Props={offer:Offer;here:{lat:number;lng:number}|null;remaining:number;disabled:boolean;error:string|null;
  respond:(decision:"accepted"|"rejected")=>void};

export function IncomingOffer({offer,here,remaining,disabled,error,respond}:Props){
  const ref=useRef<HTMLDialogElement>(null);
  const [declining,setDeclining]=useState(false);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const pickup=offer.pickup_label||placeLabel(offer.pickup_lat,offer.pickup_lng);
  const drop=offer.dropoff_label||placeLabel(offer.dropoff_lat,offer.dropoff_lng);
  return <dialog className="incoming-offer" aria-labelledby="offer-heading" ref={ref}
    onCancel={e=>{e.preventDefault();setDeclining(false);}}>
    <div className="offer-frame">
      <header><div><small>{offer.code} · Pune</small><h1 id="offer-heading">New delivery offer</h1></div>
        <strong role="timer" data-testid="offer-countdown" className={remaining<=8?"urgent":""}>{remaining}s</strong>
      </header>
      <div className="offer-time"><i style={{width:Math.min(100,remaining*100/30)+"%"}}/></div>
      <div className="offer-scroll">
        <div className="trip-canvas">
          <DriverTripMap here={here?{lat:here.lat,lng:here.lng,label:"You"}:null}
            pickup={{lat:offer.pickup_lat,lng:offer.pickup_lng,label:"Pickup"}}
            dropoff={{lat:offer.dropoff_lat,lng:offer.dropoff_lng,label:"Drop-off"}}/>
        </div>
        <section>
          <div className="offer-goods"><strong>{offer.title}</strong>
            {offer.deadline&&<span>Due {new Date(offer.deadline).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"})}</span>}
          </div>
          <div className="journey"><div><small>Pickup</small><b>{pickup}</b></div>
            <div><small>Drop-off</small><b>{drop}</b></div></div>
        </section>
      </div>
      <footer>
        {error&&<div role="alert">{error}</div>}
        {declining?<><strong>Return this offer to dispatch?</strong><div className="slide-confirm">
          <button className="btn ghost" disabled={disabled} onClick={()=>setDeclining(false)}>Go back</button>
          <button className="btn" disabled={disabled} onClick={()=>respond("rejected")}>Confirm decline</button></div></>:<>
          <SwipeAction testId="accept-offer" label="accept" disabled={disabled} onCommit={()=>respond("accepted")}/>
          <button type="button" className="offer-decline" disabled={disabled} data-testid="reject-offer" onClick={()=>setDeclining(true)}>Decline offer</button>
        </>}
      </footer>
    </div>
  </dialog>;
}
