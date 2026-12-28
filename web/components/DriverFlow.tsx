"use client";

import { confirmAction } from "@/lib/confirmAction";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ThemedSelect } from "@/components/Controls";
import { DriverTripMap } from "@/components/DriverTripMap";
import { usePreferences } from "@/components/Preferences";
import { FleetSkeleton } from "@/components/Skeletons";
import { Button, ErrorState } from "@/components/ui";
import { driverQueue } from "@/lib/driverQueue";
import { placeLabel } from "@/lib/places";

import {Photo,Preview,Bill,type Shipment} from "./Shipment";
import {DriverAccount,type Section} from "./DriverAccount";
import {IncomingOffer} from "./IncomingOffer";
import {SwipeAction} from "./SwipeAction";
import "./phone.css";

export type Offer = {
  code:string;merchant:string;
  pickup_label:string;dropoff_label:string;title:string;customer_name:string;shipment?:Shipment;
  id: string;
  order_id: string;
  status: string;
  expires_at: string;
  order_status: string;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  deadline?: string;
  eta_minutes?: number;
};

type LiveDriver = {
  driverId: string;
  lat: number;
  lng: number;
  seq: number;
  quality: "good" | "low";
};

export function DriverFlow({
  driverId,
  visible=true,screen,go,named,
  onBound,
}: {
  driverId: string | null;
  visible?:boolean;
  screen:Section|"driver";
  go:(id:Section|"settings"|"driver")=>void;
  named:(name:string)=>void;
  onBound: (driverId: string) => void;
}) {
  const { tx } = usePreferences();
  const [drivers, setDrivers] = useState<{ id: string; name: string;plate:string;paused:boolean }[]>([]);
  const [working,progress]=useState(false);
  const requests=useRef(0);
  async function act(task:()=>Promise<void>){
    if(working)return;
    progress(true);
    try{await task();}catch{setSyncError("Could not update the job. Check your connection and retry.");}
    finally{progress(false);}
  }
  const [changing,setChanging]=useState(false);
  const [choice, setChoice] = useState(driverId ?? "drv-001");
  const [proof,attach]=useState({id:"",url:""});
  const [reading,read]=useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [parcel,setParcel]=useState({id:"",url:""});
  const acceptedId=offer?.status==="accepted"?offer.id:"";
  useEffect(()=>{
    if(!acceptedId)return;
    let mounted=true;
    fetch("/api/backend/driver/offer/"+acceptedId+"/photo",{cache:"no-store"}).then(r=>r.json())
      .then(data=>{if(mounted&&data.photo)setParcel({id:acceptedId,url:data.photo});}).catch(()=>{});
    return ()=>{mounted=false;};
  },[acceptedId]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [now, setNow] = useState(() => Date.now());
  const [offline, setOffline] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [live, setLive] = useState<LiveDriver | null>(null);
  const liveRef = useRef<LiveDriver | null>(null);

  const {flushQueue,queueLength,sendOrQueue,rejected,dismiss}=useMemo(()=>driverQueue(driverId),[driverId]);
  const [syncError,setSyncError]=useState<string|null>(null);

  function refreshWaiting() {
    setSyncError(rejected());
    setWaiting(queueLength());
    setOffline(!navigator.onLine || queueLength() > 0);
  }

  async function loadOffer() {
    const seq=++requests.current;
    const response = await fetch("/api/backend/driver/offer", { credentials: "include", cache: "no-store" });
    if (response.status === 401) {
      window.dispatchEvent(new Event("fleet:unauthorized"));
      throw new Error("Sign in required.");
    }
    if (!response.ok) throw new Error("offer failed");
    const data = (await response.json()) as { offer: Offer | null };
    if(seq===requests.current&&!queueLength())setOffer(data.offer);
  }

  async function loadLive() {
    const response = await fetch("/api/backend/driver/live", { credentials: "include", cache: "no-store" });
    if (!response.ok) return null;
    const data = (await response.json()) as { driver: LiveDriver };
    setLive(data.driver);
    liveRef.current = data.driver;
    return data.driver;
  }

  const refreshQueued=useEffectEvent(refreshWaiting);
  const pollOffer=useEffectEvent(loadOffer);
  const publish=useEffectEvent(sendOrQueue);
  const sync=useEffectEvent(flushQueue);
  const queueSize=useEffectEvent(queueLength);
  useEffect(() => {
    void fetch("/api/backend/driver/drivers", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("drivers failed");
        const data = (await response.json()) as { drivers: { id: string; name: string;plate:string;paused:boolean }[] };
        setDrivers(data.drivers);
        if (driverId) {
          await pollOffer();
          await loadLive();
        }
        refreshQueued();
        setState("ready");
      })
      .catch(() => setState("error"));
  }, [driverId]);

  useEffect(() => {
    if (!driverId) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      void pollOffer().catch(() => {
        setOffline(true);
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [driverId]);

  useEffect(() => {
    if (!driverId) return;
    let cancelled = false;
    const ping = async () => {
      if (cancelled) return;
      try {
        const current = navigator.onLine ? await loadLive() : liveRef.current;
        const point = current ?? liveRef.current;
        if (!point) return;
        const seq = Math.max(Date.now(), Number(liveRef.current?.seq || point.seq || 0) + 1);
        liveRef.current = { ...point, seq };
        await publish("ping", "/api/backend/driver/pings", {
          lat: point.lat,
          lng: point.lng,
          recordedAt: new Date().toISOString(),
          seq,
          quality: point.quality || "good",
        });
        refreshQueued();
      } catch {
        setOffline(true);
        refreshQueued();
      }
    };
    void ping();
    const timer = window.setInterval(() => void ping(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [driverId]);

  useEffect(() => {
    const onOffline = () => {
      setOffline(true);
      refreshQueued();
    };
    const onOnline = () => {
      void sync().then(() => {
        refreshQueued();
        setOffline(!navigator.onLine || queueSize() > 0);
        void pollOffer().catch(() => undefined);
      });
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => {
      if (navigator.onLine && queueSize()) {
        void sync().then(() => refreshQueued());
      } else {
        refreshQueued();
      }
    }, 1000);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [driverId]);

  async function bind() {
    if (!await confirmAction(`Take over ${choice}?`, "This account will receive job offers for this vehicle.", "Take over")) return;
    const response = await fetch("/api/backend/driver/bind", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driverId: choice }),
    });
    if (!response.ok) {
      setState("error");
      return;
    }
    setChanging(false);
    liveRef.current=null;setLive(null);setOffer(null);
    onBound(choice);
  }

  async function respond(decision: "accepted" | "rejected") {
    if (!offer) return;
    if(Date.now()>=Date.parse(offer.expires_at))return;
    setChanging(false);
    const response=await sendOrQueue("offer", `/api/backend/driver/offer/${offer.id}`, { decision });
    if(decision==="accepted")go("driver");
    if(response.queued)setOffer(decision==="accepted"?{...offer,status:"accepted"}:null);
    refreshWaiting();
    if (navigator.onLine && queueLength() === 0) await loadOffer().catch(() => setOffline(true));
  }

  async function advance(status: "picked_up" | "delivered") {
    if (!offer) return;
    const result=await sendOrQueue("status", `/api/backend/driver/orders/${offer.order_id}/status`, {
      status,proof:status==="delivered"&&proof.id===offer.id?proof.url:null
    }).catch(()=>null);
    if(!result){setSyncError("Unable to save update. Check device storage or remove the photo and retry.");return;}
    if(result.queued)setOffer(status==="delivered"?null:{...offer,order_status:status});
    refreshWaiting();
    if (navigator.onLine && queueLength() === 0) await loadOffer().catch(() => setOffline(true));
  }

  const vehicleName = useMemo(
    () => drivers.find((driver) => driver.id === driverId)?.name ?? driverId,
    [drivers, driverId],
  );

  useEffect(()=>{named(vehicleName||"");},[named,vehicleName]);
  const remaining=offer?Math.max(0,Math.ceil((Date.parse(offer.expires_at)-now)/1000)):0;
  const incoming=offer?.status==="offered";
  return <>{renderPage()}
    {incoming&&remaining>0&&<IncomingOffer key={offer.id} offer={offer} here={live} remaining={remaining}
      disabled={working} error={syncError} respond={decision=>void act(()=>respond(decision))}/>}
  </>;

  function renderPage(){
  if(!visible)return null;
  if (state === "loading") return <FleetSkeleton />;
  if (state === "error") {
    return <ErrorState title="Driver screen failed" body="The job could not be loaded. Refresh and try again." onRetry={() => window.location.reload()} />;
  }

  if(!driverId&&screen==="profile")return <section className="driver-account"><h1>My profile</h1>
    <div className="account-block"><p>Choose a simulated driver to see their profile and trip history.</p>
      <Button onClick={()=>go("vehicle")}>Choose vehicle</Button><Button tone="ghost" onClick={()=>go("settings")}>Settings & sign out</Button></div></section>;
  if (!driverId || (screen==="driver"&&changing && !offer && !waiting)) {
    return (
      <section className="panel bind-screen" data-testid="driver-bind">
        <h2>{tx("bindTitle")}</h2>
        <p className="muted">{tx("bindLead")}</p>
        <ThemedSelect
          label={tx("yourVehicle")}
          testId="driver-select"
          value={choice}
          onChange={setChoice}
          options={drivers.map((driver) => ({ value: driver.id, label: `${driver.name} · ${driver.id} · ${driver.plate}` }))}
        />
        <Button type="button" data-testid="driver-bind-submit" disabled={working||choice===driverId} onClick={() => void act(bind)}>
          {tx("bindAction")}
        </Button>
        {driverId&&<Button tone="ghost" onClick={()=>setChanging(false)}>Cancel</Button>}
      </section>
    );
  }

  if(screen!=="driver")return <DriverAccount current={offer??undefined} key={screen} driverId={driverId} screen={screen} go={go}
    locked={!!offer||offline||waiting>0} change={()=>{setChanging(true);go("driver");}}
    saved={p=>setDrivers(rows=>rows.map(d=>d.id===p.id?{id:p.id,name:p.name,plate:p.plate,paused:p.paused}:d))}/>;
  const current=drivers.find(d=>d.id===driverId);
  const dropping=offer?.order_status==="picked_up";
  const pickup=offer&&(offer.pickup_label||placeLabel(offer.pickup_lat,offer.pickup_lng));
  const drop=offer&&(offer.dropoff_label||placeLabel(offer.dropoff_lat,offer.dropoff_lng));
  const plate=current?.plate;
  const due=offer?.deadline&&new Date(offer.deadline).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"});
  if(incoming)return <div role="status">{remaining?"New offer":tx("jobTimedOut")}</div>;
  return <section className="trip" data-testid="driver-offer">
    <div className="shift-row">
      <div className="shift-avatar">{vehicleName?.split(" ").map(w=>w[0]).slice(0,2).join("")}</div>
      <div><strong>{vehicleName}</strong><small>{plate} · {driverId}</small></div>
      {!offer&&!offline&&!waiting?<button className="shift-switch" onClick={()=>go("vehicle")}>My vehicle</button>:
      <span className="trip-code">{offer?.code}</span>}
    </div>
    {syncError&&<div role="alert">{syncError} <button onClick={()=>{dismiss();setSyncError(null);}}>Dismiss</button></div>}
    {(offline||waiting>0)&&<div className="shift-alert" data-testid="driver-queue-waiting" role="status">{waiting?`${waiting} ${tx("waitingSync")}.`:tx("offlineWait")}</div>}
    <div className="trip-canvas">
      <DriverTripMap
        here={live?{lat:live.lat,lng:live.lng,label:tx("youAreHere")}:null}
        pickup={offer&&!dropping?{lat:offer.pickup_lat,lng:offer.pickup_lng,label:tx("pickup")}:null}
        dropoff={offer?{lat:offer.dropoff_lat,lng:offer.dropoff_lng,label:tx("dropoff")}:null}/>
      {!offline&&!waiting&&<span className="shift-sync" data-testid="driver-queue-clear">{current?.paused?"On break":live?.quality==="low"?"Weak GPS":live?"Online":"Locating…"}</span>}
    </div>
    <div className="trip-sheet">
      {!offer?<div className="idle-trip" data-testid="empty-state">
        <span className="idle-signal" aria-hidden><i/></span>
        <h1>{offline?"Waiting for connection":current?.paused?"On break":"Ready for a job"}</h1>
        <p>{offline?tx("offlineWait"):current?.paused?"Resume offers in Vehicle when you’re ready.":"New offers appear here. You’ll have 30 seconds to respond."}</p>
      </div>:<>
        <div className="trip-heading"><div>
          <small>{dropping?"2 of 2 · "+tx("dropoff"):"1 of 2 · "+tx("pickup")}</small>
          <h1>{dropping?drop:pickup}</h1></div>
          <div className="trip-eta"><strong>{offer.eta_minutes} min</strong><small>ETA</small></div>
        </div>
        <div className="trip-meta"><span>{offer.title}</span>{due&&<b>Due {due}</b>}</div>
        <div className="trip-stop"><i className={dropping?"collected":""}/><div><small>{dropping?tx("pickedUp"):tx("dropoff")}</small>{dropping?pickup:drop}</div></div>
        {offer.status==="accepted"&&<>
          <div className="trip-contact"><div><small>Recipient</small><b>{offer.customer_name}</b></div>
            {offer.shipment?.phone&&<a href={"tel:"+offer.shipment.phone}>Call recipient</a>}</div>
          {offer.shipment?.notes&&<p className="trip-note">{offer.shipment.notes}</p>}
          {parcel.url&&parcel.id===acceptedId&&<Preview src={parcel.url} label="Package"/>}
          {offer.shipment&&<Bill s={offer.shipment}/>}
          {dropping&&<Photo key={offer.id} label="Delivery proof" value={proof.id===offer.id?proof.url:""} set={url=>attach({id:offer.id,url})} busy={read}/>}
        </>}
      </>}
    </div>
    {offer&&<div className="trip-actions">
      {dropping?
        <SwipeAction key={offer.id} testId="mark-delivered" label="deliver" disabled={working||reading} onCommit={()=>void act(()=>advance("delivered"))}/>:
        <Button disabled={working} data-testid="mark-picked-up" onClick={()=>void act(()=>advance("picked_up"))}>{tx("pickedUp")}</Button>}
    </div>}
  </section>;
}
}
