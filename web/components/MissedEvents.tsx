"use client";

import { useEffect, useState } from "react";
import { FleetSkeleton } from "@/components/Skeletons";

type OrderEvent = {
  seq: number;
  kind: string;
  entityType: string;
  entityId: string;
};

const SEQ_KEY = "fleet_dispatcher_last_seq";
export function MissedEvents() {
  const [state, setState] = useState<"loading" | "ready">("loading");
  const [missed, setMissed] = useState<OrderEvent[]>([]);
  const [note, setNote] = useState("Watching for missed order events.");

  useEffect(() => {
    let cancelled = false;

    async function recover(reason: string) {
      const last = Number(window.sessionStorage.getItem(SEQ_KEY) || "0");
      let cursor=last;
      const fresh:OrderEvent[]=[];
      for(;;){
        const response=await fetch("/api/backend/dispatcher/events?afterSeq="+cursor,{credentials:"include",cache:"no-store",signal:AbortSignal.timeout(12000)});
        if(response.status===401)window.dispatchEvent(new Event("fleet:unauthorized"));
        if(!response.ok)throw new Error("Event sync unavailable");
        const {events}:{events:OrderEvent[]}=await response.json();
        if(cancelled)return;
        if(!events.length)break;
        const next=events[events.length-1].seq;
        if(next<=cursor)throw new Error("Event cursor stalled");
        cursor=next;
        if(last)fresh.push(...events);
        if(events.length<100)break;
      }
      window.sessionStorage.setItem(SEQ_KEY,String(cursor));
      if (last === 0) {
        setMissed([]);
        setNote("Order event cursor is set. A reconnect will fetch only newer events.");
      } else if (fresh.length) {
        setMissed(fresh);
        setNote(`${reason}: recovered ${fresh.length} missed order event${fresh.length === 1 ? "" : "s"} after seq ${last}.`);
      } else {
        setMissed((current) => current);
        setNote((current) => (current.includes("recovered") ? current : `${reason}: no new order events after seq ${last}.`));
      }
      setState("ready");
    }

    let syncing=false;
    function sync(reason:string){
      if(syncing)return;
      syncing=true;
      void recover(reason).catch(()=>{
        if(cancelled)return;
        setNote("Event sync paused. Retrying automatically.");
        setState("ready");
      }).finally(()=>{syncing=false;});
    }
    sync("Refresh");
    const onOnline = () => sync("Reconnect");
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => {
      if (navigator.onLine) sync("Reconnect");
    }, 4000);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, []);

  if (state === "loading") return <FleetSkeleton />;

  return (
    <section className="panel" data-testid="missed-events">
      <details open={missed.length>0}><summary>Order event sync · {missed.length ? missed.length+" recovered" : note.includes("paused") ? "Paused" : "Details"}</summary>
      <p className="muted" data-testid="missed-events-note">
        {note}
      </p>
      {missed.length ? (
        <ul data-testid="missed-events-list">
          {missed.map((event) => (
            <li key={event.seq}>
              {event.seq} {event.kind} {event.entityId}
            </li>
          ))}
        </ul>
      ) : null}
      </details>
    </section>
  );
}
