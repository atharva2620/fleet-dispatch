"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker, Polyline, Polygon } from "leaflet";
import { usePreferences } from "@/components/Preferences";
import { TrackingSkeleton } from "@/components/Skeletons";
import { ErrorState, Skeleton } from "@/components/ui";
import { plan, type Point } from "@/lib/routePlan";
import { driverMarkerIcon, placeMarkerIcon } from "@/lib/mapMarkers";

type LiveDriver = {
  driverId: string;
  lat: number;
  lng: number;
  recordedAt: string;
  seq: number;
  quality: "good" | "low";
  updatedAt: string;
};

type PingEvent = LiveDriver & { type: "driver.ping"; serverTime: string };

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function LiveMap({focus,onFocus,zone,zoneDrivers,job,onOrder,offer}:{
  offer?:React.ReactNode;
  job?:{id:string;status:string;code?:string;pickupLat:number;pickupLng:number;dropoffLat:number;dropoffLng:number};
  onOrder:(id:string)=>void;
  focus:{id:string}|null; onFocus:(value:{id:string}|null)=>void; zone:string; zoneDrivers:Set<string>|null;
}) {
  const selected=focus?.id;
  const polygons=useRef<Record<string,Polygon>>({});
  const [planned,setPlanned]=useState("");
  const [recentCount,setRecentCount]=useState(0);
  const [historyRetry,retryHistory]=useState(0);
  const [bootRetry,restart]=useState(0);
  const [tileError,setTileError]=useState(false);
  const [reset,fit]=useState(0);
  const { dispatch, tx } = usePreferences();
  const showLabels = dispatch.mapLabels;
  const mapNode = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markers = useRef<Record<string, Marker>>({});
  const trailRef = useRef<Polyline | null>(null);
  const routeRef = useRef<Polyline | null>(null);
  const fitted = useRef(false);
  const [historyState, setHistoryState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [historyCount, setHistoryCount] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [connected, setConnected] = useState(false);
  const [drivers, setDrivers] = useState<Record<string, LiveDriver>>({});
  const [latency, setLatency] = useState({ median: 0, max: 0, samples: 0 });
  const [now, setNow] = useState(0);
  const completed=useRef<number[]>([]);
  const [delivery,setDelivery]=useState({median:0,max:0,n:0});
  const samples = useRef<number[]>([]);
  const updated=useRef(new Map<string,number>());

  useEffect(() => {
    let changes:Record<string,LiveDriver>={};
    let cancelled = false;
    const latest = new Map<string, number>();
    let socket: WebSocket | null = null;
    let retry: number | null = null;
    let resize: ResizeObserver | null = null;

    async function boot() {
      try {
        const leaflet = await import("leaflet");
        await import("leaflet/dist/leaflet.css");
        if (cancelled || !mapNode.current) return;
        const map = leaflet.map(mapNode.current, { zoomControl: true }).setView([18.5204, 73.8567], 12);
        leaflet
          .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            attribution: "&copy; OpenStreetMap",
          })
          .on("tileerror",()=>{if(!cancelled)setTileError(true);})
          .on("tileload",()=>{if(!cancelled)setTileError(false);})
          .addTo(map);
        function scaleMarkers(){
          map.getContainer().classList.toggle("overview",map.getZoom()<=12);
        }
        map.on("zoomend",scaleMarkers);
        scaleMarkers();
        mapRef.current = map;
        resize = new ResizeObserver(() => map.invalidateSize());
        resize.observe(mapNode.current);

        const zoneResponse = await fetch("/api/backend/dispatcher/zones", { credentials: "include", cache: "no-store" });
        if (zoneResponse.ok) {
          const zoneData = (await zoneResponse.json()) as {
            zones: { id: string; name: string; geojson: { coordinates: number[][][] } }[];
          };
          if(cancelled)return;
          for (const zone of zoneData.zones) {
            const ring = zone.geojson.coordinates[0].map(([lng, lat]) => [lat, lng] as [number, number]);
            const layer = leaflet.polygon(ring, { color: "#d91d3f", weight: 1, fillOpacity: 0.08 }).addTo(map);
            polygons.current[zone.id]=layer;
            if (showLabels) layer.bindTooltip(zone.name);
          }
        }

        const liveResponse = await fetch("/api/backend/dispatcher/live", { credentials: "include", cache: "no-store" });
        if (liveResponse.status === 401) {
          window.dispatchEvent(new Event("fleet:unauthorized"));
          throw new Error("Sign in required.");
        }
        if (!liveResponse.ok) throw new Error("Could not load live drivers.");
        const live = (await liveResponse.json()) as { drivers: LiveDriver[] };
        if(cancelled)return;
        const next: Record<string, LiveDriver> = {};
        const bounds: [number, number][] = [];
        for (const driver of live.drivers) {
          updated.current.set(driver.driverId,Date.parse(driver.updatedAt));
          next[driver.driverId] = driver;
          bounds.push([driver.lat, driver.lng]);
          const stale = Date.now() - Date.parse(driver.updatedAt) > 5000;
          const marker = leaflet
            .marker([driver.lat, driver.lng], {
              title: driver.driverId,
              icon: driverMarkerIcon(leaflet, driver.driverId, {
                stale,
                low: driver.quality === "low",
                label: showLabels,
              }),
            })
            .addTo(map);
          marker.bindTooltip(driver.driverId);
          marker.on("click", () => onFocus({id:driver.driverId}));
          latest.set(driver.driverId, Number(driver.seq));
          markers.current[driver.driverId] = marker;
        }
        if (bounds.length && !fitted.current) {
          map.fitBounds(bounds, { padding: [28, 28], maxZoom: 13 });
          fitted.current = true;
        }
        window.setTimeout(() => {if(!cancelled)map.invalidateSize();}, 80);
        if (!cancelled) {
          setDrivers(next);
          setState("ready");
        }

        const connect = async () => {
          const ticketResponse = await fetch("/api/backend/auth/ws-ticket", { credentials: "include", cache: "no-store" });
          if (ticketResponse.status === 401) {
            window.dispatchEvent(new Event("fleet:unauthorized"));
            throw new Error("Sign in required.");
          }
          if (!ticketResponse.ok) throw new Error("Could not open the live socket.");
          const { ticket,port } = (await ticketResponse.json()) as { ticket:string;port?:number };
          if(cancelled)return;
          const socketProtocol = window.location.protocol === "https:" ? "wss" : "ws";
          socket = new WebSocket(`${socketProtocol}://${window.location.hostname}:${port||4000}/ws?ticket=${encodeURIComponent(ticket)}`);
          socket.onopen = () => setConnected(true);
          socket.onclose = () => {
            if(cancelled)return;
            setConnected(false);
            retry=window.setTimeout(reconnect,1500);
          };
          socket.onmessage = (event) => {
            const payload = JSON.parse(String(event.data)) as PingEvent | { type: string };
            if (payload.type !== "driver.ping") return;
            const ping = payload as PingEvent;
            if (cancelled || Number(ping.seq) <= (latest.get(ping.driverId) ?? 0)) return;
            latest.set(ping.driverId, Number(ping.seq));
            const receivedAt = Date.now();
            updated.current.set(ping.driverId,Date.parse(ping.serverTime));
            const marker = markers.current[ping.driverId];
            const recordPaint = () => {
              const delay = Date.now() - receivedAt;
              samples.current = [...samples.current.slice(-49), delay];
            };
            const recordPosition=()=>{
              if(document.visibilityState!=="visible")return;
              const age=Date.now()-Date.parse(ping.recordedAt);
              if(age>=0)completed.current=[...completed.current.slice(-199),age];
            };
            if (marker) {
              const from = marker.getLatLng();
              const started = performance.now();
              let painted=false;
              const animate = (frame: number) => {
                if (cancelled || latest.get(ping.driverId) !== Number(ping.seq)) return;
                const t = Math.min(1, Math.max(0, frame - started) / 800);
                marker.setLatLng([from.lat + (ping.lat - from.lat) * t, from.lng + (ping.lng - from.lng) * t]);
                if(t>0 && !painted){
                  painted=true;
                  marker.getElement()?.setAttribute("data-painted-seq",String(ping.seq));
                  recordPaint();
                }
                if(t===1)recordPosition();
                if (t < 1) requestAnimationFrame(animate);
              };
              requestAnimationFrame(animate);
              const node=marker.getElement();
              node?.classList.toggle("warning",ping.quality==="low");
              node?.classList.remove("stale");
            } else if (mapRef.current) {
              const created = leaflet
                .marker([ping.lat, ping.lng], {
                  title: ping.driverId,
                  icon: driverMarkerIcon(leaflet, ping.driverId, { low: ping.quality === "low", label: showLabels }),
                })
                .addTo(mapRef.current);
              created.bindTooltip(ping.driverId);
              created.on("click", () => onFocus({id:ping.driverId}));
              markers.current[ping.driverId] = created;
              recordPaint();
            }
            changes[ping.driverId]={
                driverId: ping.driverId,
                lat: ping.lat,
                lng: ping.lng,
                recordedAt: ping.recordedAt,
                seq: ping.seq,
                quality: ping.quality,
                updatedAt: ping.serverTime,
            };
          };
        };

        function reconnect(){
          if(cancelled)return;
          void connect().catch(()=>{
            if(cancelled)return;
            setConnected(false);
            retry=window.setTimeout(reconnect,3000);
          });
        }
        reconnect();
      } catch {
        if (!cancelled) setState("error");
      }
    }

    void boot();
    const clock = window.setInterval(() => {
      setNow(Date.now());
      const delta=changes;
      changes={};
      if(Object.keys(delta).length)setDrivers(current=>({...current,...delta}));
      const s=samples.current, c=completed.current;
      setLatency({median:median(s),max:Math.max(0,...s),samples:s.length});
      setDelivery({median:median(c),max:Math.max(0,...c),n:c.length});
    },500);
    return () => {
      window.clearInterval(clock);
      cancelled = true;
      if (retry) window.clearTimeout(retry);
      resize?.disconnect();
      socket?.close();
      mapRef.current?.remove();
      mapRef.current = null;
      markers.current = {};
      polygons.current = {};
      fitted.current = false;
    };
  }, [showLabels,onFocus,bootRetry]);

  useEffect(()=>{
    if(state!=="ready" || !mapRef.current)return;
    const map=mapRef.current;
    for(const [id,layer] of Object.entries(polygons.current)){
      layer.setStyle({weight:id===zone?2:1,fillOpacity:id===zone ? .15 : .045});
    }
    const marker=focus && markers.current[focus.id];
    if(marker){
      map.setView(marker.getLatLng(),Math.max(14,map.getZoom()),{animate:false});
      map.getContainer().scrollIntoView({block:"nearest"});
    }
    else if(zone && polygons.current[zone])map.fitBounds(polygons.current[zone].getBounds(),{padding:[14,14],maxZoom:14});
    else {
      const points=Object.values(markers.current).map(m=>{const p=m.getLatLng();return [p.lat,p.lng] as [number,number];});
      if(points.length)map.fitBounds(points,{padding:[28,28],maxZoom:13});
    }
  },[focus,state,zone,reset]);

  useEffect(()=>{
    for(const [id,marker] of Object.entries(markers.current)){
      const el=marker.getElement();
      if(!el)continue;
      el.classList.toggle("selected",id===selected);
      el.classList.toggle("stale",now-(updated.current.get(id)??0)>5000);
      el.hidden=!!zoneDrivers && !zoneDrivers.has(id) && id!==selected;
      if(marker.options.zIndexOffset!==(id===selected?1000:0))marker.setZIndexOffset(id===selected?1000:0);
    }
  },[selected,now,zoneDrivers,state]);

  const picked=job?.status==="picked_up";
  const pickupLat=job?.pickupLat, pickupLng=job?.pickupLng, dropLat=job?.dropoffLat, dropLng=job?.dropoffLng;
  useEffect(()=>{
    if(state!=="ready" || !selected || pickupLat==null || pickupLng==null || dropLat==null || dropLng==null)return;
    const pickup:[number,number]=[pickupLat,pickupLng], drop:[number,number]=[dropLat,dropLng];
    let plannedLine:Polyline|undefined;
    let timer:number;
    const pins:Marker[]=[];
    let cancelled=false;
    void import("leaflet").then(L=>{
      const map=mapRef.current;
      if(cancelled||!map)return;
      if(!picked)pins.push(L.marker(pickup,{icon:placeMarkerIcon(L,"Pickup","pickup"),zIndexOffset:800}).addTo(map));
      pins.push(L.marker(drop,{icon:placeMarkerIcon(L,"Drop-off","drop"),zIndexOffset:800}).addTo(map));
      const bounds=L.latLngBounds(picked?[drop]:[pickup,drop]);
      const driver=markers.current[selected];
      if(driver)bounds.extend(driver.getLatLng());
      const fit=()=>map.fitBounds(bounds,{paddingTopLeft:[48,28],paddingBottomRight:[48,96],maxZoom:15});
      fit();
      async function draw(initial:boolean){
        if(cancelled||!map)return;
        try{
          const pos=markers.current[selected!]?.getLatLng();
          if(!pos)throw Error("No position");
          const start:Point=[pos.lat,pos.lng];
          const route=await plan(picked?[start,drop]:[start,pickup,drop]);
          if(cancelled)return;
          plannedLine?.remove();
          plannedLine=L.polyline(route.points,{color:"#058bc4",weight:5,opacity:.92,interactive:false}).addTo(map);
          setPlanned(route.km.toFixed(1)+" km planned · blue");
          if(initial){bounds.extend(plannedLine.getBounds());fit();}
        }catch{
          if(!cancelled){plannedLine?.remove();setPlanned("Road plan unavailable");}
        }
        if(!cancelled)timer=window.setTimeout(()=>void draw(false),15000);
      }
      setPlanned("Planning…");
      void draw(true);
    });
    return ()=>{cancelled=true;window.clearTimeout(timer);plannedLine?.remove();pins.forEach(pin=>pin.remove());};
  },[pickupLat,pickupLng,dropLat,dropLng,selected,state,picked]);

  useEffect(() => {
    trailRef.current?.remove();
    routeRef.current?.remove();
    if (!selected || state!=="ready") return;
    let cancelled = false;
    let timer:number;
    async function loadHistory(background=false) {
      if(!background)setHistoryState("loading");
      try {
        const response = await fetch(`/api/backend/dispatcher/drivers/${selected}/history`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!response.ok) throw new Error("history failed");
        const data = (await response.json()) as {
          trail: { lat: number; lng: number }[];
          route: { lat: number; lng: number }[];
        };
        const leaflet = await import("leaflet");
        if (cancelled || !mapRef.current) return;
        trailRef.current?.remove();
        routeRef.current?.remove();
        trailRef.current = leaflet
          .polyline(
            data.trail.map((point) => [point.lat, point.lng]),
            { color: "#9a918c", weight: 3 },
          )
          .addTo(mapRef.current);
        routeRef.current = leaflet
          .polyline(
            data.route.map((point) => [point.lat, point.lng]),
            { color: "#d91d3f", weight: 4 },
          )
          .addTo(mapRef.current);
        setRecentCount(data.route.length);
        setHistoryCount(data.trail.length);
        setHistoryState("ready");
      } catch {
        if (!cancelled) setHistoryState("error");
      } finally {
        if(!cancelled)timer=window.setTimeout(()=>void loadHistory(true),15000);
      }
    }
    void loadHistory();
    return () => {
      window.clearTimeout(timer);
      cancelled = true;
    };
  }, [selected,state,historyRetry]);

  const list = Object.values(drivers).filter(d=>!zoneDrivers||zoneDrivers.has(d.driverId));
  const stale = now ? list.filter((driver) => now - Date.parse(driver.updatedAt) > 5000).length : 0;
  const low = list.filter((driver) => driver.quality === "low").length;

  if(state==="error")return <ErrorState title="Live map unavailable" body="Could not load driver locations." onRetry={()=>{setState("loading");restart(n=>n+1);}}/>;
  return <section className="desk-map">
    <header><h2>{tx("liveMap")}</h2>
      <span className={"desk-stream"+(connected?" online":"")}>{connected?list.length+" drivers":state==="loading"?"Connecting":"Reconnecting…"}</span>
      <button className="desk-link" onClick={()=>{onFocus(null);fit(n=>n+1);}}>
        <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5"/></svg>
        {zone?"Fit zone":"Fit fleet"}
      </button>
    </header>
    <div className="desk-canvas">
      <div ref={mapNode} className="map" data-testid="live-map"/>
      {state==="loading" && <div className="desk-cover"><TrackingSkeleton/></div>}
      {tileError && <span className="desk-tiles">Street tiles unavailable</span>}
      {selected && <div className="desk-detail" data-testid="driver-detail">
        <strong>{selected}{job&&<small>{planned}</small>}</strong>
        {!drivers[selected]?<span>No GPS fix</span>:historyState==="ready"?<span>{historyCount?<>30 min trail · {historyCount} points{recentCount>1?" · Latest "+recentCount+" in red":""}</>:"No movement recorded in 30 min"}</span>:
          historyState==="error"?<button onClick={()=>retryHistory(n=>n+1)}>History failed · Retry</button>:<Skeleton lines={1}/>}
        {job && <button className="desk-link" onClick={()=>onOrder(job.id)}>{job.code||"Order"} ↗</button>}
        <button aria-label="Close driver details" onClick={()=>onFocus(null)}>×</button>
        {offer}
      </div>}
    </div>
    <footer>
      <span className="desk-key">GPS</span><span className="desk-key weak">{low} low quality</span><span className="desk-key old">{stale} stale</span>
      <details><summary>Diagnostics</summary>
        <p data-testid="latency">Receive-to-marker latency median {latency.median} ms, max {latency.max} ms, samples {latency.samples}.<br/>GPS to full position · median {delivery.median} ms · max {delivery.max} ms · {delivery.n} completed updates.</p>
      </details>
    </footer>
  </section>;
}
