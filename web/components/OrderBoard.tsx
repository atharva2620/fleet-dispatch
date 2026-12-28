"use client";

import {DriverPicker} from "./DriverPicker";
import {NewOrderDialog} from "./NewOrderDialog";
import {Bill,Preview,money,type Shipment} from "./Shipment";
import { confirmAction } from "@/lib/confirmAction";

import { useEffect, useRef, useState } from "react";
import { ThemedSelect } from "@/components/Controls";
import { usePreferences } from "@/components/Preferences";
import { OrdersSkeleton } from "@/components/Skeletons";
import { Button, EmptyState, ErrorState, Pager } from "@/components/ui";

type Order = {
  id: string;
  code: string;
  shipment?:Shipment; updatedAt:string; vehicle?:string; driverName?:string; accepted:boolean;hasPhoto:boolean;hasProof:boolean;
  title: string;
  merchant: string;
  pickupLabel: string;
  dropoffLabel: string;
  customerName: string;
  driverId: string | null;
  status: string;
  etaMinutes: number;
  late: boolean;
  deadline: string;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
};

type OrderFilter = "open" | "waiting" | "active" | "late" | "delivered" | "all";

const PAGE_SIZE = 8;

export function OrderBoard({ initialOrder = "", onCreate }: { onCreate:()=>void; initialOrder?: string }) {
  const { tx, dispatch } = usePreferences();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [orders, setOrders] = useState<Order[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [filter, setFilter] = useState<OrderFilter>(initialOrder ? "all" : dispatch.defaultFilter);
  const [query, setQuery] = useState(initialOrder);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, choose] = useState({id:"",value:""});
  const [vehicles,setVehicles]=useState<{value:string;label:string}[]>([]);
  const [picker,openPicker]=useState("");
  const [sending,setSending]=useState(false);
  const [notice,notify]=useState("");

  const [editing,edit]=useState<{order:Order;photo:string}|null>(null);
  const [images,show]=useState<{key:string;package?:string;proof?:string}|null>(null);
  const selected = orders.find(o=>o.id===selectedId) ?? orders[0];
  const assignDriver=choice.id===selected?.id&&vehicles.some(v=>v.value===choice.value)?choice.value:"";
  const imageKey=selected&&(selected.hasPhoto||selected.hasProof)?selected.id+"?v="+selected.updatedAt:"";
  useEffect(()=>{
    if(!imageKey)return;
    let active=true;
    fetch("/api/backend/dispatcher/orders/"+imageKey.replace("?","/photos?"),{cache:"no-store"})
      .then(r=>r.json()).then(data=>{if(active)show({...data,key:imageKey});})
      .catch(()=>{if(active)setError("Unable to load photos.");});
    return ()=>{active=false;};
  },[imageKey]);
  const pictures=images?.key===imageKey?images:null;
  const requestId = useRef(0);
  async function load(nextPage = page, nextFilter = filter, nextQuery = query, silent = false) {
    const request = ++requestId.current;
    if (!silent && request === 1) setState("loading");
    try {
      const params = new URLSearchParams({
        page: String(nextPage),
        pageSize: String(PAGE_SIZE),
        filter: nextFilter,
        q: nextQuery,
      });
      const response = await fetch(`/api/backend/dispatcher/orders?${params}`, { credentials: "include", cache: "no-store" });
      if (response.status === 401) {
        window.dispatchEvent(new Event("fleet:unauthorized"));
        throw new Error("Sign in required.");
      }
      if (!response.ok) throw new Error("Could not load orders.");
      const data = (await response.json()) as { orders: Order[]; page: number; total: number; totalPages: number };
      if (request !== requestId.current) return;
      setOrders(data.orders);
      if(data.orders.length===1&&data.orders[0].id===nextQuery)setQuery(data.orders[0].code);
      void fetch("/api/backend/dispatcher/facts",{cache:"no-store"}).then(r=>r.json()).then(({drivers}:{drivers:{id:string;name:string;paused:boolean;busy:boolean;stale:boolean}[]})=>{
        if(request!==requestId.current)return;
        const available=drivers.filter(d=>!d.paused&&!d.busy).map(d=>({value:d.id,label:d.name+" · "+d.id+(d.stale?" · stale GPS":"")}));
        setVehicles(available);

      }).catch(()=>setError("Could not refresh driver availability."));
      setPage(data.page);
      setTotal(data.total);
      setTotalPages(data.totalPages);
      setSelectedId(current=>data.orders.some(o=>o.id===current)?current:data.orders[0]?.id??null);
      setState("ready");
    } catch {
      if (request === requestId.current) setState("error");
    }
  }

  useEffect(() => {
    const initial = window.setTimeout(() => void load(page, filter, query), 0);
    const timer = window.setInterval(() => {
      void load(page, filter, query, true);
    }, 4000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, filter, query]);

  async function sendOffer(order:Order,driverId:string) {
    if(sending)return;
    setSending(true);
    setError(null);
    try{
      const response=await fetch("/api/backend/dispatcher/orders/"+order.id+"/assign",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({driverId,version:order.updatedAt,idempotencyKey:"ui-"+order.id+"-"+driverId+"-"+Date.now()}),
        signal:AbortSignal.timeout(10000)
      });
      if(!response.ok)throw Error((await response.json()).error||"Could not send the offer.");
      openPicker("");choose({id:"",value:""});
      notify(order.code+" · Offer sent to "+driverId);
      window.setTimeout(()=>notify(""),4500);
    }catch(e){
      const message=e instanceof Error&&e.name==="Error"?e.message:"Could not verify the offer. Check the order before retrying.";
      setError(message);
      throw Error(message);
    }finally{
      setSending(false);
      void load(page,filter,query,true);
    }
  }

  async function assign(order:Order) {
    const name=vehicles.find(v=>v.value===assignDriver)?.label;
    if(!name||!await confirmAction("Assign "+order.code+"?",name+" will receive a 30-second offer for "+order.title+".","Send offer"))return;
    await sendOffer(order,assignDriver).catch(()=>{});
  }

  async function advance(order: Order) {
    const next = order.status === "assigned" ? "picked_up" : order.status === "picked_up" ? "delivered" : null;
    if (!next) return;
    if (!await confirmAction(`Mark ${order.code || order.id} as ${next.replace("_"," ")}?`, next === "delivered" ? "This closes the delivery and releases the driver." : "Confirm the driver has collected the package.", "Update order")) return;
    const response = await fetch(`/api/backend/dispatcher/orders/${order.id}/status`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    setError(response.ok ? null : (await response.json()).error || "Status change failed.");
    await load(page, filter, query, true);
  }

  function statusLabel(order: Order) {
    if(order.status==="assigned"&&!order.accepted)return "Offer sent";
    if (order.status === "created") return tx("statusCreated");
    if (order.status === "assigned") return tx("statusAssigned");
    if (order.status === "picked_up") return tx("statusPickedUp");
    return tx("statusDelivered");
  }

  if (state === "loading") return <OrdersSkeleton />;
  if (state === "error") return <ErrorState title="Orders failed" body="The order list could not be loaded." onRetry={() => void load()} />;



  return (
    <div className="manifest" data-testid="order-board">
      {editing&&<NewOrderDialog {...editing} onDismiss={()=>edit(null)} onCreated={id=>{edit(null);setSelectedId(id);openPicker("");setFilter("all");setQuery(editing.order.code);setPage(1);void load(1,"all",editing.order.code,true);}}/>}
      <div className="manifest-title"><h1>{tx("orders")} <small>{total}</small></h1><Button type="button" onClick={onCreate}>＋ {tx("createOrder")}</Button></div>
      <div className="manifest-grid">
      <section className="manifest-list">
          <input type="search" aria-label={tx("searchOrders")} placeholder="Search order, recipient, phone, address or driver" data-testid="order-search" value={orders.find(o=>o.id===query)?.code||query}
            onChange={e=>{setQuery(e.target.value);setPage(1);}}/>
          <div className="filters" data-testid="order-filters">
            {(["open", "waiting", "active", "late", "delivered", "all"] as OrderFilter[]).map((item) => (
              <button
                key={item}
                type="button"
                className={filter === item ? "active" : ""} aria-pressed={filter===item}
                data-testid={`order-filter-${item}`}
                onClick={() => {
                  openPicker("");setError(null);setFilter(item);
                  setPage(1);
                }}
              >
                {item === "open"
                  ? tx("filterOpen")
                  : item === "waiting"
                    ? tx("filterWaiting")
                    : item === "active"
                      ? tx("filterActive")
                      : item === "late"
                        ? tx("late")
                        : item === "delivered"
                          ? tx("statusDelivered")
                          : tx("filterAll")}
              </button>
            ))}
          </div>
        {query&&<button className="pin-link" onClick={()=>{setQuery("");setPage(1);}}>Clear search ×</button>}
        {orders.length === 0 ? (
          <EmptyState title="No orders on this page" body="Change the filter, or create a Pune order." />
        ) : (
          <div className="manifest-rows">
            <div className="parcel-row headings"><span>Order / goods</span><span>Route</span><span>Status / due</span><span>Total</span></div>
            {orders.map(o=><button type="button" className="parcel-row" key={o.id} data-testid={"order-"+o.id} aria-pressed={o.id===selected.id}
              onClick={()=>{setSelectedId(o.id);setError(null);openPicker("");if(document.querySelector(".manifest")!.clientWidth<=880)document.getElementById("booking-detail")?.scrollIntoView();}}>
              <span><b>{o.code}</b><small>{o.title}</small></span>
              <span className="journey"><span>{o.pickupLabel}</span><span>{o.dropoffLabel}</span></span>
              <span><b className={"stage "+o.status}>{o.status==="created"?"Waiting":o.status==="picked_up"?"In transit":o.status==="assigned"&&o.accepted?"Assigned":statusLabel(o)}</b><small className={o.late?"overdue":""}>{o.late?"Late · ":""}{o.status==="delivered"?"Closed":new Date(o.deadline).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})}</small></span>
              <span>{o.shipment?<><b>{money(o.shipment.unitPrice*o.shipment.quantity+o.shipment.fare)}</b><small>Qty {o.shipment.quantity}</small></>:"—"}</span>
            </button>)}
          </div>
        )}
        <Pager page={page} totalPages={totalPages} total={total} onPage={setPage} testId="orders-pager" />
      </section>

      <section className="manifest-detail" id="booking-detail">
        {notice&&<div className="offer-notice" role="status">{notice}</div>}
        {error&&<div role="alert">{error}</div>}
        {selected?<div data-testid="order-detail">
          <div className="manifest-title"><b>{selected.code}</b><span className={"stage "+selected.status}>{statusLabel(selected)}</span>
          {selected.status==="created"&&<button className="pin-link" disabled={selected.hasPhoto&&!pictures?.package} onClick={()=>edit({order:selected,photo:pictures?.package||""})}>Edit order</button>}</div>
          <h2>{selected.title}</h2>
          <small className={selected.late?"overdue":""}>{selected.status==="delivered"?"Delivered":"Due"} · {new Date(selected.status==="delivered"?selected.updatedAt:selected.deadline).toLocaleString("en-IN",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"})} IST {selected.status!=="delivered"&&" · ETA "+selected.etaMinutes+" min"}</small>
          <div className="journey"><div>{selected.pickupLabel===selected.merchant?"Pickup":"Pickup · "+selected.merchant}<small>{selected.pickupLabel}</small></div>
          <div>Drop-off · {selected.customerName}<small>{selected.dropoffLabel}</small>
          {selected.shipment?.phone&&<a href={"tel:"+selected.shipment.phone}>{selected.shipment.phone}</a>}</div></div>
          {selected.shipment?.notes&&<p>{selected.shipment.notes}</p>}
          {pictures?.package&&<Preview src={pictures.package} label="Package"/>}
          {pictures?.proof&&<Preview src={pictures.proof} label="Delivery proof"/>}
          {selected.shipment&&<Bill s={selected.shipment}/>}
          {selected.driverId?<div className="vehicle"><strong>{selected.driverName||selected.driverId}</strong><small>{selected.driverId}</small><b>{selected.vehicle}</b></div>:
            null}
            {selected.status === "created" ? (
              <div className="offer-tools">
                <Button type="button" disabled={sending} data-testid={`suggest-${selected.id}`} onClick={()=>{setError(null);openPicker(selected.id+selected.updatedAt);}}>
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M8 2L10 8L16 10L10 12L8 18L6 12L0 10L6 8ZM16 0L17 3L20 4L17 5L16 8L15 5L12 4L15 3Z"/></svg>
                  {tx("suggest")}
                </Button>
                <div className="manual-offer">
                  <ThemedSelect label="Choose manually" testId="assign-driver" value={assignDriver} onChange={value=>choose({id:selected.id,value})}
                    options={[{value:"",label:"Search available drivers"},...vehicles]}/>
                  <Button type="button" tone="ghost" disabled={!assignDriver||sending} data-testid={`assign-${selected.id}`} onClick={()=>void assign(selected)}>
                    {tx("assign")}
                  </Button>
                </div>
              </div>
            ) : selected.status==="assigned"&&!selected.accepted?<p>Waiting for the driver to accept the offer.</p>:selected.status !== "delivered" ? (
              <Button type="button" data-testid={`advance-${selected.id}`} onClick={() => void advance(selected)}>
                {selected.status === "assigned" ? tx("pickedUp") : tx("delivered")}
              </Button>
            ) : null}
          </div>
         : <p>Select an order to view its details.</p>}
        {selected?.status==="created"&&picker===selected.id+selected.updatedAt&&
          <DriverPicker order={selected} available={vehicles.map(v=>v.value)} close={()=>openPicker("")}
            sending={sending} send={id=>sendOffer(selected,id)}/>}
      </section>
      </div>
    </div>
  );
}
