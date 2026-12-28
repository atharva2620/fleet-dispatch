"use client";

import { confirmAction } from "@/lib/confirmAction";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BrandLockup, BrandMark } from "@/components/Brand";
import { DispatcherCopilot } from "@/components/DispatcherCopilot";
import { DispatcherVoiceNotes } from "@/components/DispatcherVoiceNotes";
import { DriverFlow } from "@/components/DriverFlow";
import { DriverVoiceNote } from "@/components/DriverVoiceNote";
import { AuditPanel, EventsPanel } from "@/components/EventsAudit";
import { Dashboard } from "@/components/Dashboard";
import { LoginForm } from "@/components/LoginForm";
import { HeaderSearch, NotificationsMenu, type NoticeItem, type SearchHit } from "@/components/HeaderChrome";
import { NavIcon } from "@/components/NavIcons";
import { NewOrderDialog } from "./NewOrderDialog";
import { OrderBoard } from "@/components/OrderBoard";
import { usePreferences } from "@/components/Preferences";
import { SettingsView } from "@/components/SettingsView";
import { LoginSkeleton } from "@/components/Skeletons";
import { ErrorState, Toast } from "@/components/ui";
import type { MessageKey } from "@/lib/i18n";
import { placeLabel } from "@/lib/places";

type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: "dispatcher" | "driver";
  driverId: string | null;
};

type ViewId = "dashboard" | "orders" | "copilot" | "voice" | "events" | "audit" | "driver" | "settings" | "history" | "vehicle" | "profile";

const DISPATCHER_NAV: { label: MessageKey; items: ViewId[] }[] = [
  { label: "navDesk", items: ["dashboard", "orders"] },
  { label: "navAssist", items: ["copilot", "voice"] },
  { label: "navRecords", items: ["events", "audit"] },
  { label: "settings", items: ["settings"] },
];
const DRIVER_NAV: { label: MessageKey; items: ViewId[] }[] = [
  { label: "navDesk", items: ["driver", "voice","history","vehicle","profile"] },
  { label: "settings", items: ["settings"] },
];
function viewKey(user:SessionUser){return "fleet:view:"+user.role+":"+user.id;}
const DESKTOP_NAV = "(min-width: 861px)";

function subscribeDesktopNav(onStoreChange: () => void) {
  const media = window.matchMedia(DESKTOP_NAV);
  media.addEventListener("change", onStoreChange);
  return () => media.removeEventListener("change", onStoreChange);
}

function desktopNavSnapshot() {
  return window.matchMedia(DESKTOP_NAV).matches;
}

function serverNavSnapshot() {
  return false;
}

function subscribeClient() {
  return () => {};
}

function clientSnapshot() {
  return true;
}

function serverClientSnapshot() {
  return false;
}

export function AppShell() {
  const { tx, notify, setSignedIn } = usePreferences();
  const [state, setState] = useState<"loading" | "anon" | "ready" | "error">("loading");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [databaseDown, setDatabaseDown] = useState(false);
  const [view, setView] = useState<ViewId>("dashboard");
  const desktopNav = useSyncExternalStore(subscribeDesktopNav, desktopNavSnapshot, serverNavSnapshot);
  const clientReady = useSyncExternalStore(subscribeClient, clientSnapshot, serverClientSnapshot);
  const [navOverride, setNavOverride] = useState<boolean | null>(null);
  const navOpen = navOverride ?? desktopNav;
  const [profileOpen, setProfileOpen] = useState(false);
  useEffect(() => {
    const closeProfile = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "profile") setProfileOpen(false);
    };
    window.addEventListener("fleet-header-menu", closeProfile);
    return () => window.removeEventListener("fleet-header-menu", closeProfile);
  }, []);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [driverName,setDriverName]=useState("");
  const [creating,setCreating] = useState(false);
  const [focusDriver, setFocusDriver] = useState<{id:string} | null>(null);
  const [targetOrder, setTargetOrder] = useState("");
  const [notices, setNotices] = useState<NoticeItem[]>([]);

  const applySession = useCallback((response: Response, data: { user?: SessionUser } | null) => {
    if (!response.ok || !data?.user) {
      setUser(null);
      setSignedIn(false);
      setState("anon");
      return;
    }
    setUser(data.user);
    setSignedIn(true);
    const account=data.user;
    const allowed=account.role==="driver"?DRIVER_NAV:DISPATCHER_NAV;
    let initial:ViewId=account.role==="driver"?"driver":"dashboard";
    try{
      const saved=JSON.parse(sessionStorage.getItem(viewKey(account))||"null");
      if(saved&&allowed.some(group=>group.items.includes(saved.view))){
        initial=saved.view;
        if(initial==="orders"&&typeof saved.order==="string")setTargetOrder(saved.order);
      }
    }catch{/* Use the role home when browser storage is disabled. */}
    setView(initial);
    setState("ready");
  }, [setSignedIn]);

  useEffect(() => {
    void fetch("/api/backend/auth/session", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { user?: SessionUser };
        applySession(response, data);
      })
      .catch(() => setState("error"));
  }, [applySession]);

  useEffect(() => {
    if (state !== "ready") return;
    const timer = window.setInterval(() => {
      void fetch("/api/backend/auth/session", { credentials: "include", cache: "no-store" })
        .then(async (response) => {
          if (response.status === 401) {
            setUser(null);
            setSignedIn(false);
            setState("anon");
            setToast("Session expired. Sign in again.");
          }
        })
        .catch(() => undefined);
      if (!navigator.onLine) {
        setDatabaseDown(true);
        return;
      }
      void fetch("/api/health", { cache: "no-store" })
        .then(async (response) => {
          const data = (await response.json()) as { status?: string; database?: string };
          setDatabaseDown(!response.ok || data.database !== "ok");
        })
        .catch(() => {
          if (navigator.onLine) setDatabaseDown(true);
        });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [state, setSignedIn]);

  useEffect(() => {
    function onUnauthorized() {
      setUser(null);
      setState("anon");
      setToast("Session expired. Sign in again.");
    }
    window.addEventListener("fleet:unauthorized", onUnauthorized);
    return () => window.removeEventListener("fleet:unauthorized", onUnauthorized);
  }, []);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!profileRef.current?.contains(event.target as Node)) setProfileOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) setNavOverride(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  useEffect(() => {
    if (state !== "ready" || !user) return;
    let cancelled = false;

    async function loadChrome() {
      if (!user) return;
      try {
        if (user.role === "dispatcher") {
          const [ordersResponse, liveResponse, activity, voice] = await Promise.all([
            fetch("/api/backend/dispatcher/facts", { credentials: "include", cache: "no-store" }),
            fetch("/api/backend/dispatcher/live", { credentials: "include", cache: "no-store" }),
            fetch("/api/backend/dispatcher/events?scope=desk&pageSize=40", { cache: "no-store" }),
            fetch("/api/backend/dispatcher/voice-notes?page=1&pageSize=20", {cache:"no-store"}).catch(()=>null),
          ]);
          if (!ordersResponse.ok || !liveResponse.ok) return;
          const pack = (await ordersResponse.json()) as {
            orders: { id: string; code?: string; title?: string; status: string; deadline: string; late: boolean; driverId?: string | null; pickupLat: number; pickupLng: number; pickupLabel?: string | null; dropoffLabel?: string | null; zoneName?: string | null }[];
            drivers: { id: string; name: string; lat: number; lng: number; zoneName?: string | null; busy: boolean; paused: boolean; stale: boolean; updatedAt: string }[];
            zones: { id: string; name: string; driverCount: number; orderCount: number }[];
          };
          const orders = pack.orders;
          const factDrivers = pack.drivers;
          const drivers = ((await liveResponse.json()) as { drivers: { driverId: string; lat: number; lng: number; updatedAt: string }[] }).drivers;
          const driverName = new Map(factDrivers.map((driver) => [driver.id, driver.name]));
          if (cancelled) return;
          const statusWord = (status: string) => status === "created" ? "waiting" : status.replaceAll("_", " ");
          setSearchHits([
            ...orders.map((order) => ({
              id: order.id,
              code: order.code ?? order.id,
              title: order.title ?? order.code ?? order.id,
              detail: `${statusWord(order.status)}${order.late ? " · late" : ""} · ${order.pickupLabel ?? placeLabel(order.pickupLat, order.pickupLng)}${order.dropoffLabel ? ` → ${order.dropoffLabel}` : ""}`,
              kind: "order" as const,
              status: order.status,
              keywords: [order.status, order.late ? "late" : "", order.driverId ?? "", order.driverId ? driverName.get(order.driverId) ?? "" : "", order.zoneName ?? "", order.pickupLabel ?? "", order.dropoffLabel ?? ""].join(" "),
            })),
            ...factDrivers.map((driver) => ({
              id: driver.id,
              code: driver.id,
              title: driver.name,
              detail: `${driver.id} · ${driver.paused ? "paused" : driver.busy ? "busy" : "free"}${driver.stale ? " · signal old" : ""} · ${driver.zoneName ?? placeLabel(driver.lat, driver.lng)}`,
              kind: "driver" as const,
              status: driver.paused ? "paused" : driver.busy ? "busy" : "free",
              keywords: `${driver.name} ${driver.id} ${driver.zoneName ?? ""} ${driver.busy ? "busy" : "free"} ${driver.paused ? "paused" : ""}`,
            })),
            ...pack.zones.map((zone) => ({
              id: zone.id,
              code: zone.name.slice(0, 2).toUpperCase(),
              title: zone.name,
              detail: `${zone.driverCount} drivers · ${zone.orderCount} open orders`,
              kind: "zone" as const,
              keywords: `${zone.name} ${zone.id} zone place`,
            })),
            ...(["dashboard", "orders", "copilot", "voice", "events", "audit", "settings"] as ViewId[]).map((id) => ({
              id,
              title: id === "dashboard" ? "Dashboard" : id === "orders" ? "Orders" : id === "copilot" ? "Copilot" : id === "voice" ? "Voice notes" : id === "events" ? "Events" : id === "audit" ? "Audit" : "Settings",
              detail: "Pune desk",
              kind: "page" as const,
              keywords: id,
            })),
          ]);
          const next: NoticeItem[] = [];
          const events: {seq:number; kind:string; createdAt:string; entityId:string; payload:{orderId?:string;driverId?:string;to?:string}}[] =
            activity.ok ? (await activity.json()).events : [];
          if (cancelled) return;
          const verbs: Record<string,string> = {
            "order.created":"Order created", "assignment.offered":"Offer sent",
            "assignment.accepted":"Offer accepted", "assignment.rejected":"Offer rejected",
            "assignment.expired":"Offer expired", "picked_up":"Picked up", "delivered":"Delivered",
          };
          for (const event of notify.jobs?events:[]) {
            const verb = verbs[event.kind === "order.status" ? event.payload.to ?? "" : event.kind];
            if (!verb) continue;
            const orderId = event.payload.orderId ?? event.entityId;
            const order = orders.find(o => o.id === orderId);
            next.push({id:`event-${event.seq}`, orderId, at:event.createdAt, kind:"job",view:"orders",
              title:`${order?.code || orderId.slice(0,8)} · ${verb}`,
              detail:[event.payload.driverId,order?.title,order?.pickupLabel].filter(Boolean).join(" · ") || orderId});
          }
          if (voice?.ok && notify.delay) {
            const {notes} = await voice.json() as {notes:{id:string; driverId:string; location:string; delayMinutes:number; transcript:string; type:string; createdAt:string; affectedOrderIds:string[]}[]};
            if(cancelled) return;
            for (const note of notes) {
              if (note.type !== "incident" && !note.delayMinutes) continue;
              const orderId = note.affectedOrderIds?.[0];
              const code = orders.find(o=>o.id===orderId)?.code;
              next.push({
                id:"incident-"+note.id,at:note.createdAt,kind:"info",view:orderId?"orders":"voice",orderId,
                title:[note.driverId, note.location!=="unknown"?note.location:"Driver report", note.delayMinutes?"+"+note.delayMinutes+" min":null].filter(Boolean).join(" · "),
                detail:(code?code+" · ":"")+note.transcript,
              });
            }
          }
          if (notify.delay) {
            for (const order of orders.filter(o=>o.late && o.status !== "delivered")) {
              next.push({ id:`late-${order.id}-${order.deadline}`, orderId:order.id, at:order.deadline,
                title:`${order.code || order.id.slice(0,8)} · Deadline missed`,
                detail:order.title || order.pickupLabel || order.status, kind:"late", view:"orders" });
            }
          }
          const now = Date.now();
          if (notify.signal) {
            for (const driver of drivers.filter((item) => now - Date.parse(item.updatedAt) > 5000).slice(0, 6)) {
              next.push({
                id: `stale-${driver.driverId}-${driver.updatedAt}`, driverId:driver.driverId,
                at: driver.updatedAt,
                title: `${driver.driverId} signal is old`,
                detail: placeLabel(driver.lat, driver.lng),
                kind: "signal",
                view: "dashboard",
              });
            }
          }
          setNotices(next.sort((a,b)=>Date.parse(b.at!) - Date.parse(a.at!)));
          return;
        }

        const offerResponse = await fetch("/api/backend/driver/offer", { credentials: "include", cache: "no-store" });
        if (!offerResponse.ok) return;
        const offer = ((await offerResponse.json()) as { offer: { id:string; expires_at:string; order_id: string; status: string; pickup_lat: number; pickup_lng: number } | null }).offer;
        if (cancelled) return;
        setSearchHits([
          ...(offer
            ? [
                {
                  id: offer.order_id,
                  title: "Current job",
                  detail: `${offer.status} · ${placeLabel(offer.pickup_lat, offer.pickup_lng)}`,
                  kind: "order" as const,
                  keywords: `${offer.status} job`,
                },
              ]
            : []),
          ...(["driver", "history", "vehicle", "voice", "profile", "settings"] as ViewId[]).map((id) => ({
            id,
            title: id === "driver" ? "Job" : id === "history" ? "History" : id === "vehicle" ? "Vehicle" : id === "voice" ? "Voice notes" : id === "profile" ? "Profile" : "Settings",
            detail: "Driver",
            kind: "page" as const,
            keywords: id,
          })),
        ]);
        const next: NoticeItem[] = [];
        if (offer?.status === "offered") {
          next.push({
            id: `offer-${offer.id}`,
            title: "New job",
            detail: `${placeLabel(offer.pickup_lat,offer.pickup_lng)} · Respond by ${new Date(offer.expires_at).toLocaleTimeString()}`,
            kind: "job",
            view: "driver",
          });
        }
        setNotices(next);
      } catch {
        // Keep the last successful snapshot while the network recovers.
      }
    }

    void loadChrome();
    const timer = window.setInterval(() => void loadChrome(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [state, user, notify.jobs, notify.delay, notify.signal]);

  useEffect(() => {
    const syncHeader = () => {
      const header = document.querySelector<HTMLElement>(".headbar");
      const bottom = header ? Math.ceil(header.getBoundingClientRect().bottom) : 0;
      document.documentElement.style.setProperty("--ops-header-bottom", `${bottom}px`);
    };
    syncHeader();
    const header = document.querySelector(".headbar");
    const observer = header ? new ResizeObserver(syncHeader) : null;
    if (header && observer) observer.observe(header);
    window.addEventListener("resize", syncHeader);
    window.addEventListener("scroll", syncHeader, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncHeader);
      window.removeEventListener("scroll", syncHeader);
    };
  }, [state, navOpen, view]);

  useEffect(()=>{
    if(state!=="ready"||!user)return;
    try{sessionStorage.setItem(viewKey(user),JSON.stringify({view,order:view==="orders"?targetOrder:""}));}
    catch{/* Private browsing may restrict storage. */}
  },[state,user,view,targetOrder]);

  useEffect(()=>{window.scrollTo(0,0);},[view]);

  async function logout() {
    if (!await confirmAction("Sign out?", "You will stop receiving live updates on this screen. Unsaved changes will be lost.", "Sign out")) return;
    const response = await fetch("/api/backend/auth/logout", { method: "POST", credentials: "include" }).catch(()=>null);
    if (!response?.ok) { setToast("Could not sign out. Try again."); return; }
    try { if(user){sessionStorage.removeItem("fleet_copilot:"+user.username);sessionStorage.removeItem(viewKey(user));} } catch { /* Storage unavailable. */ }
    setNotices([]);
    setSearchHits([]);
    setTargetOrder("");
    setUser(null);
    setSignedIn(false);
    setState("anon");
    setProfileOpen(false);
    setToast("Signed out.");
  }

  if (state === "loading") return <LoginSkeleton />;

  if (state === "error") {
    return (
      <main className="login-shell">
        <ErrorState
          title="Could not check the session"
          body="The backend did not answer."
          onRetry={() => {
            setState("loading");
            void fetch("/api/backend/auth/session", { credentials: "include", cache: "no-store" })
              .then(async (response) => {
                const data = (await response.json()) as { user?: SessionUser };
                applySession(response, data);
              })
              .catch(() => setState("error"));
          }}
        />
      </main>
    );
  }

  if (state === "anon" || !user) {
    return (
      <>
        <LoginForm />
        {toast ? <Toast message={toast} /> : null}
      </>
    );
  }

  const dispatcher = user.role === "dispatcher";
  const navGroups = dispatcher ? DISPATCHER_NAV : DRIVER_NAV;
  const titleKey = view as MessageKey;

  return (
    <div
      className={`ops-shell ${dispatcher?"":"phone-shell"} ${clientReady && !navOpen ? "nav-closed" : ""}`}
      data-testid={dispatcher ? "dispatcher-shell" : "driver-shell"}
    >
      {dispatcher && creating && <NewOrderDialog onDismiss={()=>setCreating(false)} onCreated={(id)=>{
        setCreating(false);setTargetOrder(id);setView("orders");setToast("Order created. Ready for assignment.");
      }}/>}
      <header className="headbar" data-testid="headbar">
        <div className="headbar-top">
          <div className="headbar-lead">
            {dispatcher&&<button
              className="icon-btn menu-btn"
              type="button"
              data-testid="open-sidebar"
              aria-controls="app-sidebar"
              aria-expanded={navOpen}
              aria-label={navOpen ? tx("closeSidebar") : tx("openSidebar")}
              title={navOpen ? tx("closeSidebar") : tx("openSidebar")}
              onClick={() => setNavOverride(!navOpen)}
            >
              <span className="menu-glyph" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </button>}
            <BrandLockup product={dispatcher?tx("product"):"Fleet Driver"} desk={dispatcher?tx("desk"):undefined} />
          </div>
          <HeaderSearch
            hits={searchHits}
            account={user.username}
            kinds={dispatcher ? ["order", "driver", "zone", "page"] : ["order", "page"]}
            placeholder={dispatcher ? tx("searchPlaceholder") : tx("searchDriverPlaceholder")}
            onViewAll={(kind) => {
              if (!dispatcher) {
                setView("driver");
                return;
              }
              setFocusDriver(null);
              setTargetOrder("");
              setView(kind === "driver" || kind === "zone" ? "dashboard" : "orders");
            }}
            onOpen={(hit) => {
              if (hit.kind === "page") {
                setView(hit.id as ViewId);
                return;
              }
              if (!dispatcher) {
                setView("driver");
                return;
              }
              setFocusDriver(hit.kind === "driver" ? { id: hit.id } : null);
              setTargetOrder(hit.kind === "order" ? hit.id : "");
              setView(hit.kind === "order" ? "orders" : "dashboard");
            }}
          />
          <div className="headbar-tools">
            {dispatcher && view !== "orders" ? (
              <button className="primary header-create" type="button" data-testid="header-create-order" onClick={() => setCreating(true)}>
                {tx("createOrder")}
              </button>
            ) : null}
            <NotificationsMenu
              key={user.username}
              account={user.username}
              items={notices}
              onOpen={(item) => { setFocusDriver(item.driverId?{id:item.driverId}:null); setTargetOrder(item.orderId ?? ""); setView(item.view); }}
              onOpenSettings={() => setView("settings")}
            />
            <span className={databaseDown?"live-dot stale":"live-dot"} title={databaseDown?tx("searchStale"):tx("live")}>
              {tx("city")}
              <span className="live-state">{databaseDown ? tx("searchStale") : tx("searchLive")}</span>
            </span>
            <span className="sr-only" data-testid="city-label">
              {tx("city")}
            </span>
            <div className="header-menu" ref={profileRef}>
              <button
                type="button"
                className="profile-btn"
                data-testid="profile-button"
                aria-label={tx("profile")}
                aria-expanded={profileOpen}
                onClick={() => {
                  if (!dispatcher) {
                    setView("profile");
                    return;
                  }
                  const next = !profileOpen;
                  if (next) window.dispatchEvent(new CustomEvent("fleet-header-menu", { detail: "profile" }));
                  setProfileOpen(next);
                }}
              >
                <span className="profile-avatar">{((!dispatcher&&driverName)||user.name||user.username).slice(0, 1).toUpperCase()}</span>
                <span className="profile-name">{(!dispatcher&&driverName)||user.name||user.username}</span>
              </button>
              {profileOpen ? (
                <div className="header-pop profile-pop" data-testid="profile-menu" role="menu">
                  <div className="profile-card">
                    <span className="profile-avatar profile-avatar-lg">{(user.name || user.username).slice(0, 1).toUpperCase()}</span>
                    <div>
                      <strong>{user.name || user.username}</strong>
                      <span>{dispatcher ? tx("roleDispatcher") : tx("roleDriver")} · {tx("profileDesk")}</span>
                      <span>{tx("profileSignedIn")} {user.username}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="profile-settings"
                    onClick={() => {
                      setView("settings");
                      setProfileOpen(false);
                    }}
                  >
                    {tx("openSettings")}
                  </button>
                  <button type="button" role="menuitem" className="profile-logout" data-testid="logout" onClick={() => void logout()}>
                    {tx("logout")}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
        <p className="sr-only">{tx(titleKey)}</p>
      </header>

      <div className="ops-body">
        {dispatcher&&<aside
          id="app-sidebar"
          className={`sidebar ${navOpen ? "open" : "rail"}`}
          data-testid="sidebar"
          data-expanded={navOpen ? "true" : "false"}
          aria-hidden={clientReady && !desktopNav && !navOpen}
          inert={clientReady && !desktopNav && !navOpen ? true : undefined}
        >
          <div className="sidebar-brand">
            <BrandMark />
            {navOpen ? (
              <div className="sidebar-wordmark">
                <p className="eyebrow">{tx("desk")}</p>
                <strong>{tx("product")}</strong>
              </div>
            ) : null}
          </div>
          <nav aria-label={tx("mainAreas")}>
            {navGroups.map((group) => (
              <div key={group.label} className="sidebar-group">
                {navOpen ? <p className="sidebar-group-label">{tx(group.label)}</p> : null}
                {group.items.map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`nav-${id}`}
                    className={view === id ? "active" : ""}
                    data-label={tx(id)}
                    title={tx(id)}
                    aria-label={tx(id)}
                    onClick={() => { setFocusDriver(null); setTargetOrder(""); setView(id); if(!desktopNav) setNavOverride(false); }}
                  >
                    <NavIcon name={id === "dashboard" ? "dashboard" : id === "orders" ? "orders" : id === "copilot" ? "copilot" : id === "voice" ? "voice" : id === "events" ? "events" : id === "audit" ? "audit" : id === "driver" ? "driver" : "settings"} />
                    {navOpen ? <span>{tx(id)}</span> : null}
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </aside>}

        {dispatcher && navOpen && !desktopNav ? (
          <button className="nav-scrim" type="button" aria-label={tx("close")} onClick={() => setNavOverride(false)} />
        ) : null}

        <div className="ops-main">
          {databaseDown ? (
            <div className="banner warning" data-testid="database-unavailable">
              Connection unavailable. Live data will resume when the service reconnects.
            </div>
          ) : null}
          {dispatcher && view === "dashboard" ? <Dashboard focusDriver={focusDriver} onFocus={setFocusDriver} onOpenOrders={(orderId="") => { setTargetOrder(orderId); setView("orders"); }} /> : null}
          {dispatcher && view === "orders" ? <OrderBoard onCreate={()=>setCreating(true)} key={targetOrder} initialOrder={targetOrder} /> : null}
          {dispatcher && view === "copilot" ? <DispatcherCopilot account={user.username} onOrder={(id) => { setTargetOrder(id); setView("orders"); }} /> : null}
          {dispatcher && view === "voice" ? <DispatcherVoiceNotes openOrder={id=>{setTargetOrder(id);setView("orders");}} /> : null}
          {dispatcher && view === "events" ? <EventsPanel openOrder={id=>{setTargetOrder(id);setView("orders");}} openDriver={id=>{setFocusDriver({id});setView("dashboard");}} /> : null}
          {dispatcher && view === "audit" ? <AuditPanel openOrder={id=>{setTargetOrder(id);setView("orders");}} openDriver={id=>{setFocusDriver({id});setView("dashboard");}} /> : null}
          {!dispatcher&&<>
            <DriverFlow key={user.driverId} driverId={user.driverId} visible={view!=="settings"&&(view!=="voice"||!user.driverId)}
              screen={view==="history"||view==="vehicle"||view==="profile"?view:"driver"} go={setView} named={setDriverName}
              onBound={driverId=>{setUser({...user,driverId});setView("driver");}}/>
            {view==="voice"&&user.driverId&&<DriverVoiceNote key={user.driverId} driverId={user.driverId}/>}
            <nav className="phone-nav" aria-label={tx("mainAreas")}>
              {(["driver","history","voice","vehicle","profile"] as const).map(id=><button key={id} type="button"
                aria-current={view===id||(view==="settings"&&id==="profile")?"page":undefined} data-testid={"nav-"+id}
                onClick={()=>{setProfileOpen(false);setView(id);window.scrollTo(0,0);}}>
                <NavIcon name={id==="driver"?"tracking":id==="history"?"orders":id==="vehicle"?"fleet":id==="profile"?"driver":id}/>{id==="profile"?"Profile":id==="voice"?"Voice":tx(id)}
              </button>)}
            </nav>
          </>}
          {view === "settings" ? <SettingsView name={dispatcher?user.name:driverName||user.name} username={user.username} role={user.role} driverId={user.driverId} logout={logout} /> : null}
        </div>
      </div>
      {toast ? <Toast message={toast} /> : null}
    </div>
  );
}
