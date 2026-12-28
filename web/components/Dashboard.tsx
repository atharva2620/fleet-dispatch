"use client";

import { useEffect, useState, useRef } from "react";
import { MapOffer } from "./MapOffer";
import { LiveMap } from "@/components/LiveMap";
import { MissedEvents } from "@/components/MissedEvents";
import { usePreferences } from "@/components/Preferences";
import { DashboardSkeleton } from "@/components/Skeletons";
import { ErrorState } from "@/components/ui";
import { placeLabel } from "@/lib/places";

import { NavIcon } from "./NavIcons";
import { ThemedSelect } from "./Controls";
import "./desk.css";

type FactDriver = {
  updatedAt:string;
  quality:string;
  zoneId:string|null;
  id: string;
  lat: number;
  lng: number;
  zoneName: string | null;
  stale: boolean;
  busy: boolean;
  paused:boolean;
};

type FactOrder = {
  deadline:string;
  etaMinutes:number;
  zoneId:string|null;
  id: string;
  code?: string;
  title?: string;
  status: string;
  late: boolean;
  driverId: string | null;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  pickupLabel?: string | null;
  dropoffLabel?: string | null;
  zoneName: string | null;
};

type FactZone = {
  id: string;
  name: string;
  driverCount: number;
  orderCount: number;
};

type Snapshot = {generatedAt:string; drivers:FactDriver[]; orders:FactOrder[]; zones:FactZone[]};
type Focus = {id:string}|null;
type Filter = "risk"|"all"|"waiting"|"active"|"late"|"free"|"signal";

function elapsed(ms:number) {
  const minutes=Math.max(0,Math.floor(ms/60000));
  if(minutes<1) return "<1m";
  if(minutes<60) return minutes+"m";
  if(minutes<1440) return Math.floor(minutes/60)+"h "+minutes%60+"m";
  return Math.floor(minutes/1440)+"d "+Math.floor(minutes%1440/60)+"h";
}

export function Dashboard({onOpenOrders,focusDriver,onFocus}:{
  onOpenOrders:(id?:string)=>void; focusDriver:Focus; onFocus:(driver:Focus)=>void;
}) {
  const {tx,locale}=usePreferences();
  const hi=locale==="hi";
  const [data,setData]=useState<Snapshot|null>(null);
  const [error,setError]=useState(false);
  const [trend,setTrend]=useState<{at:number;open:number;busy:number}[]>([]);
  const [attempt,setAttempt]=useState(0);
  const [filter,setFilter]=useState<Filter>("all");
  const [zone,setZone]=useState("");
  const queue=useRef<HTMLElement>(null);
  const desk=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    let timer:number;
    async function refresh(){
      try{
        const response=await fetch("/api/backend/dispatcher/facts",{
          credentials:"include",cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(8500)])
        });
        if(response.status===401) window.dispatchEvent(new Event("fleet:unauthorized"));
        if(!response.ok) throw new Error("Snapshot unavailable");
        const snapshot:Snapshot=await response.json();
        if(signal.aborted)return;
        setData(snapshot);
        const at=Date.parse(snapshot.generatedAt);
        setTrend(rows=>[...rows.filter(r=>at-r.at<300000),{at,open:snapshot.orders.filter(o=>o.status!=="delivered").length,busy:snapshot.drivers.filter(d=>d.busy).length}]);
        setError(false);
      }catch{
        if(!signal.aborted)setError(true);
      }finally{
        if(!signal.aborted)timer=window.setTimeout(refresh,4000);
      }
    }
    void refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[attempt]);

  function retry(){setAttempt(n=>n+1);}
  function show(next:Filter){
    setFilter(next);
    queue.current?.querySelector(".desk-list")?.scrollTo(0,0);
    if(window.matchMedia("(max-width: 850px)").matches) queue.current?.scrollIntoView({block:"nearest"});
  }
  function locate(id:string){
    onFocus({id});
    desk.current?.firstElementChild?.scrollIntoView({block:"center"});
  }

  if(!data)return error?<ErrorState title="Dashboard unavailable" body="Could not reach the Pune dispatch service." onRetry={retry}/>:<DashboardSkeleton/>;
  const {orders,drivers,zones}=data;
  const now=Date.parse(data.generatedAt);
  const open=orders.filter(o=>o.status!=="delivered");
  const inZone=(item:FactDriver|FactOrder)=>!zone || item.zoneId===zone;
  const local=open.filter(inZone).sort((a,b)=>Date.parse(a.deadline)-Date.parse(b.deadline));
  const fleet=drivers.filter(inZone);
  const waiting=local.filter(o=>o.status==="created");
  const active=local.filter(o=>o.status==="assigned"||o.status==="picked_up");
  const free=fleet.filter(d=>!d.paused&&!d.busy && !d.stale);
  const stale=fleet.filter(d=>d.stale);
  const late=local.filter(o=>o.late);
  const risky=(o:FactOrder)=>!o.late && now+o.etaMinutes*60000>Date.parse(o.deadline);
  const risk=local.filter(risky);
  const lists={risk,all:local,waiting,active,late,free,signal:stale};
  const tabs:Record<Filter,string>={
    risk:hi?"जोखिम":"At risk",all:hi?"सभी":"All orders",waiting:hi?"प्रतीक्षा":"Unassigned",active:tx("activeJobs"),
    late:tx("late"),free:tx("freeDrivers"),signal:hi?"पुराना सिग्नल":"Stale GPS"
  };
  const metrics=[
    ["all","open-orders","orders",tx("openOrders"),waiting.length+(hi?" बिना ड्राइवर":" unassigned")],
    ["active","active-jobs","tracking",tx("activeJobs"),active.filter(o=>o.status==="picked_up").length+(hi?" रास्ते में":" in transit")],
    ["free","free-drivers","driver",tx("freeDrivers"),hi?"ताज़ा GPS":"Recent GPS only"],
    ["late","exceptions","events",hi?"देरी वाले ऑर्डर":"Late orders",late.filter(o=>!o.driverId).length+(hi?" बिना ड्राइवर":" need a driver")]
  ] as const;
  const orderRows=filter==="signal"||filter==="free"?[]:lists[filter];
  const driverRows=filter==="signal"?stale:filter==="free"?free:[];
  const zoneOptions=[{value:"",label:hi?"सभी क्षेत्र":"All zones"},...zones.map(z=>({value:z.id,label:z.name}))];
  const outside={driverCount:drivers.filter(d=>!d.zoneId).length,orderCount:open.filter(o=>!o.zoneId).length};
  return <div className="desk" data-testid="dashboard-view">
    <div className="desk-title">
      <div><h1>{hi?"पुणे डिस्पैच":"Pune dispatch"}</h1>
        <span className="desk-sync">{hi?"अपडेट":"Updated"} {new Date(now).toLocaleTimeString("en-GB",{timeZone:"Asia/Kolkata"})} IST</span>
      </div>
      <ThemedSelect compact testId="desk-zone" label={hi?"क्षेत्र":"Dispatch zone"} value={zone} options={zoneOptions}
        onChange={id=>{setZone(id);onFocus(null);setFilter("all");}}/>
    </div>
    {error && <div role="alert" className="desk-error">Refresh failed. Showing the last snapshot. <button onClick={retry}>Retry</button></div>}
    <div className="desk-stats">
      {metrics.map(([key,test,icon,name,hint])=><button key={key} onClick={()=>show(key)} aria-pressed={filter===key} data-testid={"stat-"+test}>
        <span><NavIcon name={icon}/>{name}</span>
        <strong>{lists[key].length}</strong><small>{hint}</small>
      </button>)}
    </div>
    {risk.length>0&&<button className="desk-risk" onClick={()=>show("risk")}>{risk.length} at risk · Projected ETA exceeds deadline →</button>}
    <div ref={desk} className="desk-grid">
      <LiveMap offer={focusDriver && free.some(d=>d.id===focusDriver.id) && !error?<MapOffer key={focusDriver.id} driver={focusDriver.id} orders={waiting} refresh={retry}/>:null} job={open.find(o=>o.driverId===focusDriver?.id)} onOrder={onOpenOrders} focus={focusDriver} onFocus={onFocus} zone={zone} zoneDrivers={zone?new Set(fleet.map(d=>d.id)):null}/>
      <section ref={queue} className="desk-queue" data-testid="dashboard-cues">
        <header><h2>{hi?"डिस्पैच कतार":"Dispatch queue"}</h2><button className="desk-link" onClick={()=>onOpenOrders()}>{tx("orders")} ↗</button></header>
        <div className="desk-tabs">
          {(["all","waiting","late","signal"] as const).map(key=><button key={key} aria-pressed={filter===key} onClick={()=>show(key)}>
            {key==="all"?(hi?"सभी":"All"):key==="signal"?"GPS":tabs[key]} <b>{lists[key].length}</b>
          </button>)}
        </div>
        <div className="desk-caption"><span>{tabs[filter]} · {lists[filter].length}</span>
          {filter==="free"||filter==="signal"?<button onClick={()=>show("all")}>{hi?"हटाएँ":"Clear"} ×</button>:<span>{filter==="active"?<button onClick={()=>show("all")}>Clear ×</button>:hi?"समय सीमा अनुसार":"Earliest deadline first"}</span>}
        </div>
        <div className="desk-list" key={filter+zone}>
          {orderRows.map(o=>{
            const pickup=o.pickupLabel||placeLabel(o.pickupLat,o.pickupLng);
            const drop=o.dropoffLabel||placeLabel(o.dropoffLat,o.dropoffLng);
            return <button key={o.id} className="desk-job" onClick={()=>onOpenOrders(o.id)}>
              <span><strong>{o.code||o.id}</strong><b className={o.late?"overdue":risky(o)?"weak-gps":"due"}>{risky(o)?"At risk · "+o.etaMinutes+"m ETA":o.late?elapsed(now-Date.parse(o.deadline))+(hi?" देर":" late"):new Date(o.deadline).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})+" IST"}</b></span>
              <span title={pickup+" → "+drop}>{pickup} → {drop}</span>
              <span><small>{o.driverId?o.driverId+" · "+(o.status==="picked_up"?tx("pickedUp"):hi?"नियुक्त":"Assigned"):tx("waitingAssign")}</small><i aria-hidden>→</i></span>
            </button>;
          })}
          {driverRows.map(d=><button key={d.id} className="desk-job" onClick={()=>locate(d.id)}>
            <span><strong>{d.id}</strong><b className={d.stale?"overdue":d.quality==="low"?"weak-gps":"due"}>{d.stale?tx("signalOld"):d.quality==="low"?"Low GPS":hi?"उपलब्ध":"Available"}</b></span>
            <span>{d.zoneName||(d.updatedAt?placeLabel(d.lat,d.lng):"Unknown location")}</span>
            <span><small>{d.updatedAt?"GPS · "+new Date(d.updatedAt).toLocaleTimeString("en-GB",{timeZone:"Asia/Kolkata"})+" IST":"No GPS fix"}</small><i>⌖</i></span>
          </button>)}
          {!lists[filter].length && <div className="desk-empty">{hi?"कोई परिणाम नहीं":"No results for this filter."}<button onClick={()=>show("all")}>{tabs.all}</button></div>}
        </div>
      </section>
    </div>
    <section className="desk-coverage" data-testid="zone-counts">
      <header><h2>{hi?"क्षेत्र कवरेज":"Zone coverage"}</h2><span data-testid="zone-outside">{hi?"क्षेत्र से बाहर":"Outside zones"} · {outside.driverCount} drivers · {outside.orderCount} orders</span></header>
      <div>{zones.map(z=><button key={z.id} aria-pressed={zone===z.id} onClick={()=>{setZone(zone===z.id?"":z.id);onFocus(null);setFilter("all");desk.current?.firstElementChild?.scrollIntoView({block:"center"});}}>
        <strong>{z.name}</strong><span>{z.driverCount} drivers · {z.orderCount} orders</span>
        <i><b style={{width:(100*z.orderCount/Math.max(1,...zones.map(row=>row.orderCount)))+"%"}}/></i>
      </button>)}</div>
    </section>
    {trend.length>1&&<section className="desk-trend">
      <strong>Pune · {Math.max(1,Math.round((now-trend[0].at)/1000))}s history</strong>
      {(["open","busy"] as const).map(key=><div key={key}>{key==="open"?"Open orders":"Busy drivers"} · {trend.at(-1)?.[key]}
        <svg viewBox="0 0 150 28" role="img" aria-label={key+" from "+trend[0][key]+" to "+trend.at(-1)?.[key]}>
          <polyline fill="none" stroke="currentColor" strokeWidth="2" points={trend.map((row,i)=>[150*i/(trend.length-1),26-24*row[key]/Math.max(1,...trend.map(t=>t[key]))].join(",")).join(" ")}/>
        </svg></div>)}
    </section>}
    <MissedEvents/>
  </div>;
}
