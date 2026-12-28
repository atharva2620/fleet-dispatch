"use client";

import { memo, useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Layer } from "leaflet";
import {plan} from "@/lib/routePlan";
import { placeMarkerIcon } from "@/lib/mapMarkers";

type Point = { lat: number; lng: number; label: string };

export const DriverTripMap=memo(function DriverTripMap({
  here,
  pickup,
  dropoff,
}: {
  here: Point | null;
  pickup: Point | null;
  dropoff: Point | null;
}) {
  const mapNode = useRef<HTMLDivElement | null>(null);
  const [activeMap, setActiveMap] = useState<LeafletMap | null>(null);
  const markers = useRef<Layer[]>([]);
  const fitted=useRef("");
  const [reset,center]=useState(0);

  useEffect(() => {
    let cancelled = false;
    let instance: LeafletMap | undefined;
    async function boot() {
      const leaflet = await import("leaflet");
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !mapNode.current) return;
      const start = { lat: 18.5204, lng: 73.8567, label: "Pune" };
      const map = leaflet.map(mapNode.current,{zoomControl:false,scrollWheelZoom:false}).setView([start.lat, start.lng], 13);
      leaflet
        .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "&copy; OpenStreetMap",
        })
        .addTo(map);
      const observer=new ResizeObserver(()=>map.invalidateSize());
      observer.observe(mapNode.current);
      map.once("unload",()=>observer.disconnect());
      instance = map;
      setActiveMap(map);
    }
    void boot();
    return () => {
      cancelled = true;
      instance?.remove();
    };
  }, []);

  useEffect(() => {
    const map = activeMap;
    if (!map) return;
    let cancelled = false;
    void import("leaflet").then(async(leaflet) => {
      if (cancelled) return;
      for (const marker of markers.current) marker.remove();
      markers.current = [];
      const points = [here, pickup, dropoff].filter((point): point is Point => Boolean(point));
      for (const point of points) {
        const kind = point === here ? "here" : point === dropoff ? "drop" : "pickup";
        const marker = leaflet
          .marker([point.lat, point.lng], {
            title: point.label,
            icon: placeMarkerIcon(leaflet, point.label, kind),
          })
          .addTo(map);
        marker.bindTooltip(point.label);
        markers.current.push(marker);
      }
      const key=JSON.stringify([reset,!!here,pickup,dropoff]);
      if (points.length&&key!==fitted.current) {
        fitted.current=key;
        map.fitBounds(
          leaflet.latLngBounds(points.map((point) => [point.lat, point.lng] as [number, number])),
          { padding: [45, 38], maxZoom: 15,animate:false },
        );
      }
      if(points.length>1){
        const route=await plan(points.map(p=>[p.lat,p.lng])).catch(()=>null);
        if(cancelled||!route?.points.length)return;
        for(const [color,weight] of [["#fff",7],["#3e73ea",4]] as const){
          markers.current.push(leaflet.polyline(route.points,{color,weight,interactive:false}).addTo(map));
        }
      }
    });
    return () => { cancelled = true; };
  }, [activeMap, here, pickup, dropoff,reset]);

  return (
    <div className="driver-map-wrap">
      <button type="button" aria-label="Recenter map" className="trip-center" onClick={()=>center(n=>n+1)}>
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/></svg>
      </button>
      <div ref={mapNode} className="map driver-map" data-testid="driver-map" />
    </div>
  );
},(a,b)=>JSON.stringify(a)===JSON.stringify(b));
