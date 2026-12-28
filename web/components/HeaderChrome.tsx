"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { usePreferences } from "@/components/Preferences";

export type SearchKind = "order" | "driver" | "zone" | "page";

export type SearchHit = {
  id: string;
  title: string;
  detail: string;
  kind: SearchKind;
  code?: string;
  status?: string;
  keywords?: string;
};

export type NoticeItem = {
  at?: string;
  orderId?: string;
  driverId?: string;
  id: string;
  title: string;
  detail: string;
  kind: "late" | "signal" | "job" | "info";
  view: "orders" | "dashboard" | "driver" | "voice" | "settings";
};

function announceHeaderMenu(name: string) {
  window.dispatchEvent(new CustomEvent("fleet-header-menu", { detail: name }));
}

function useExclusiveMenu(name: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOther = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== name) setOpen(false);
    };
    const escape = (event:KeyboardEvent) => { if (event.key==="Escape") setOpen(false); };
    window.addEventListener("keydown",escape);
    window.addEventListener("fleet-header-menu", onOther);
    return () => {
      window.removeEventListener("keydown",escape);
      window.removeEventListener("fleet-header-menu", onOther);
    };
  }, [name]);
  function setExclusive(next: boolean) {
    if (next) announceHeaderMenu(name);
    setOpen(next);
  }
  return [open, setExclusive] as const;
}

const SEARCH_KINDS: SearchKind[] = ["order", "driver", "zone", "page"];
const KIND_LABEL: Record<SearchKind, "searchKindOrders" | "searchKindDrivers" | "searchPlaces" | "searchPages"> = {
  order: "searchKindOrders",
  driver: "searchKindDrivers",
  zone: "searchPlaces",
  page: "searchPages",
};

function recentKey(account: string) {
  return `fleet_search_recent:${account}`;
}

function readRecent(account: string): SearchHit[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(recentKey(account)) || "[]") as SearchHit[];
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.id && item.kind).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function rememberRecent(account: string, hit: SearchHit) {
  const next = [hit, ...readRecent(account).filter((item) => !(item.kind === hit.kind && item.id === hit.id))].slice(0, 8);
  window.localStorage.setItem(recentKey(account), JSON.stringify(next));
}

function badge(hit: SearchHit) {
  if (hit.kind === "order") return hit.code ?? "Order";
  if (hit.kind === "driver") return hit.title.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase() || "Dr";
  if (hit.kind === "zone") return hit.title.slice(0, 2).toUpperCase();
  return "Go";
}

function aliases(needle: string) {
  if (needle === "open" || needle === "new") return ["created", "open"];
  if (needle === "active" || needle === "on trip") return ["assigned", "picked_up", "offered", "accepted"];
  if (needle === "done" || needle === "complete") return ["delivered"];
  return [needle];
}

function scoreHit(hit: SearchHit, needle: string) {
  const hay = `${hit.title} ${hit.detail} ${hit.id} ${hit.code ?? ""} ${hit.status ?? ""} ${hit.keywords ?? ""}`.toLowerCase();
  const code = (hit.code ?? "").toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const terms = aliases(needle);
  const matched = terms.some((term) => hay.includes(term)) || (digits.length >= 3 && code.replace(/\D/g, "").endsWith(digits));
  if (!matched && !(code === needle || hit.id.toLowerCase() === needle || hit.title.toLowerCase() === needle)) return -1;
  let score = 1;
  if (code === needle || hit.id.toLowerCase() === needle) score += 120;
  if (digits.length >= 3 && code.replace(/\D/g, "") === digits) score += 90;
  if (hit.title.toLowerCase() === needle) score += 70;
  if (code.startsWith(needle) || hit.title.toLowerCase().startsWith(needle)) score += 40;
  if (hit.kind === "order") score += 4;
  return score;
}

export function HeaderSearch({
  hits,
  account,
  onOpen,
  onViewAll,
  kinds = SEARCH_KINDS,
  placeholder,
}: {
  hits: SearchHit[];
  account: string;
  onOpen: (hit: SearchHit) => void;
  onViewAll?: (kind: SearchKind) => void;
  kinds?: SearchKind[];
  placeholder?: string;
}) {
  const { tx } = usePreferences();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useExclusiveMenu("search");
  const [filter, setFilter] = useState<SearchKind | "all">("all");
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<SearchHit[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const needle = query.trim().toLowerCase();

  const ranked = useMemo(() => {
    if (!needle) return [];
    return hits
      .map((hit) => ({ hit, score: scoreHit(hit, needle) }))
      .filter((row) => row.score >= 0 && kinds.includes(row.hit.kind) && (filter === "all" || row.hit.kind === filter))
      .sort((a, b) => b.score - a.score || a.hit.title.localeCompare(b.hit.title))
      .map((row) => row.hit);
  }, [filter, hits, needle]);

  const groups = useMemo(() => {
    if (!needle) {
      const recentHits = recent
        .map((item) => hits.find((hit) => hit.kind === item.kind && hit.id === item.id) ?? item)
        .filter((hit) => filter === "all" || hit.kind === filter);
      const pages = hits.filter((hit) => hit.kind === "page" && (filter === "all" || filter === "page"));
      return [
        recentHits.length ? { label: tx("searchRecent"), items: recentHits } : null,
        pages.length ? { label: tx("searchGoTo"), items: pages } : null,
      ].filter((group): group is { label: string; items: SearchHit[] } => Boolean(group));
    }
    return SEARCH_KINDS.map((kind) => {
      const items = ranked.filter((hit) => hit.kind === kind).slice(0, 5);
      return items.length ? { label: tx(KIND_LABEL[kind]), items } : null;
    }).filter((group): group is { label: string; items: SearchHit[] } => Boolean(group));
  }, [filter, hits, needle, ranked, recent, tx]);

  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  useEffect(() => {
    setRecent(readRecent(account));
  }, [account]);

  useEffect(() => {
    setActive(0);
  }, [needle, filter, open]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [setOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  function choose(hit: SearchHit) {
    rememberRecent(account, hit);
    setRecent(readRecent(account));
    onOpen(hit);
    setOpen(false);
    setQuery("");
    setFilter("all");
  }

  function onSearchKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(flat.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const exact = ranked.find((hit) => (hit.code ?? "").toLowerCase() === needle || hit.id.toLowerCase() === needle);
      const hit = exact ?? flat[active];
      if (hit) choose(hit);
    } else if (event.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  const filters = ([
    { id: "all", label: tx("searchAll") },
    { id: "order", label: tx("searchKindOrders") },
    { id: "driver", label: tx("searchKindDrivers") },
    { id: "zone", label: tx("searchPlaces") },
    { id: "page", label: tx("searchPages") },
  ] as { id: SearchKind | "all"; label: string }[]).filter((item) => item.id === "all" || kinds.includes(item.id));

  return (
    <div className={`header-search${open ? " is-open" : ""}`} ref={rootRef}>
      <span className="search-glyph" aria-hidden="true" />
      <input
        ref={inputRef}
        data-testid="header-search"
        value={query}
        placeholder={placeholder ?? tx("searchPlaceholder")}
        aria-label={tx("search")}
        aria-expanded={open}
        aria-controls="header-search-results"
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onSearchKey}
      />
      <kbd className="search-kbd" aria-hidden="true">/</kbd>
      {open ? (
        <div className="header-pop search-panel" id="header-search-results" data-testid="search-results" role="listbox">
          <div className="search-filters" role="tablist" aria-label={tx("search")}>
            {filters.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                className={filter === item.id ? "active" : ""}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {flat.length === 0 ? <p className="muted search-empty">{needle ? tx("searchEmpty") : tx("searchHint")}</p> : null}
          {groups.map((group) => (
            <section key={group.label} className="search-group">
              <h3>{group.label}</h3>
              {group.items.map((hit) => {
                const index = flat.findIndex((item) => item.kind === hit.kind && item.id === hit.id);
                return (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    className={index === active ? "active" : ""}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(hit)}
                  >
                    <span className={`search-badge kind-${hit.kind}`}>{badge(hit)}</span>
                    <span className="search-copy">
                      <strong>{hit.title}</strong>
                      <span>{hit.detail}</span>
                    </span>
                  </button>
                );
              })}
            </section>
          ))}
          {needle && onViewAll ? (
            <div className="search-footer">
              <button type="button" onClick={() => { onViewAll(filter === "driver" || filter === "zone" ? "driver" : "order"); setOpen(false); }}>
                {filter === "driver" || filter === "zone" ? tx("searchViewDrivers") : tx("searchViewOrders")}
              </button>
              <span>{tx("searchKeys")}</span>
            </div>
          ) : (
            <div className="search-footer">
              <span>{tx("searchKeys")}</span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

const READ_KEY = "fleet_notice_read";

function readStoredIds(key:string) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || "[]") as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function NotificationsMenu({
  account,
  items,
  onOpen,
  onOpenSettings,
}: {
  account: string;
  items: NoticeItem[];
  onOpen: (item: NoticeItem) => void;
  onOpenSettings: () => void;
}) {
  const { tx } = usePreferences();
  const [open, setOpen] = useExclusiveMenu("notifications");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(()=>setNow(Date.now()),15000); return ()=>clearInterval(timer); }, []);
  const storageKey = READ_KEY + ":" + account;
  const [saved,setSaved]=useState<string[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [filter, setFilter] = useState<"all" | "unread" | "late" | "signal" | "job" | "info" | "saved">("all");
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync=()=>{setReadIds(readStoredIds(storageKey));setSaved(readStoredIds(storageKey+":saved"));};
    const frame = requestAnimationFrame(sync);
    window.addEventListener("storage",sync);
    return () => {cancelAnimationFrame(frame);window.removeEventListener("storage",sync);};
  }, [storageKey]);

  function storeRead(next: string[]) {
    setReadIds(next);
    try { window.localStorage.setItem(storageKey, JSON.stringify(next.slice(-500))); } catch { /* Keep the inbox usable in private browsing. */ }
  }

  const visible = items.filter((item) => {
    if (filter === "saved") return saved.includes(item.id);
    if (filter === "unread") return !readIds.includes(item.id);
    if (filter === "all") return true;
    return item.kind === filter;
  });
  const unread = items.filter((item) => !readIds.includes(item.id)).length;

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [setOpen]);

  return (
    <div className="header-menu" ref={rootRef}>
      <button
        type="button"
        className="icon-btn"
        data-testid="notifications-button"
        aria-label={tx("notifications")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <BellIcon />
        {unread > 0 ? <span className="badge">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="header-pop notifications-pop" data-testid="notifications-panel">
          <div className="panel-head">
            <strong>
              {tx("notifications")}
              {unread ? ` · ${unread}` : ""}
            </strong>
            <button type="button" className="linkish" data-testid="notifications-mark-read" disabled={!unread} onClick={() => storeRead([...new Set([...readIds,...items.map(item=>item.id)])])}>
              {tx("markRead")}
            </button>
          </div>
          <div className="filters notice-filters">
            {(["all", "unread", "saved", "info", "late", "signal", "job"] as const).map((item) => (
              <button key={item} type="button" className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>
                {item === "saved" ? "Starred" : item === "info" ? "Incidents" : item === "all"
                  ? tx("filterAll")
                  : item === "unread"
                    ? tx("noticeUnread")
                    : item === "late"
                      ? tx("late")
                      : item === "signal"
                        ? tx("signalOld")
                        : tx("noticeJobs")}
              </button>
            ))}
          </div>
          <div className="inbox-feed">
            {!visible.length && <p className="inbox-clear">{filter === "unread" ? "You’re all caught up." : tx("notificationsEmpty")}</p>}
            {visible.map((item,index) => {
              const read = readIds.includes(item.id);
              const day = (at?:string) => at ? new Date(at).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"}) : "Current job";
              const time = item.at ? new Date(item.at) : null;
              const minutes = time ? Math.max(0,Math.floor((now-time.getTime())/60000)) : 0;
              return <div key={item.id}>
                {(!index || day(visible[index-1].at)!==day(item.at)) && <h4>{day(item.at)}</h4>}
                <div className={`inbox-row ${read ? "seen" : "fresh"} ${item.kind}`}>
                  <button className="inbox-item" type="button" data-testid={`notice-${item.id}`} onClick={()=>{
                    storeRead([...new Set([...readIds,item.id])]); onOpen(item); setOpen(false);
                  }}>
                    <span className="inbox-symbol" aria-hidden>{item.kind==="info"?"◉":item.kind==="late"?"!":item.kind==="signal"?"⌁":"↗"}</span>
                    <span><strong>{item.title}</strong><span className="muted">{item.detail}</span>
                      {time && <time dateTime={item.at} title={time.toLocaleString()}>{item.kind==="signal"?"Last ping · ":""}{minutes<1?"Just now":minutes<60?minutes+" min ago":time.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</time>}
                    </span>
                  </button>
                  <button className="inbox-star" aria-pressed={saved.includes(item.id)} title="Star notification" aria-label={"Star notification: "+item.title}
                    onClick={()=>{
                      const ids=saved.includes(item.id)?saved.filter(id=>id!==item.id):[...saved,item.id].slice(-500);
                      setSaved(ids);
                      try{localStorage.setItem(storageKey+":saved",JSON.stringify(ids));}catch{/* Storage may be disabled. */}
                    }}>{saved.includes(item.id)?"★":"☆"}</button>
                  <button className="inbox-toggle" title={read?"Mark unread":"Mark read"} aria-label={(read?"Mark unread: ":"Mark read: ")+item.title}
                    onClick={()=>storeRead(read?readIds.filter(id=>id!==item.id):[...readIds,item.id])}>{read?"○":"●"}</button>
                </div>
              </div>;
            })}
          </div>
          <button
            type="button"
            className="linkish"
            data-testid="notifications-settings"
            onClick={() => {
              onOpenSettings();
              setOpen(false);
            }}
          >
            {tx("noticeSettings")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 22a2.2 2.2 0 0 0 2.2-2.2h-4.4A2.2 2.2 0 0 0 12 22Zm7-5.2V11a7 7 0 1 0-14 0v5.8L3.5 18.3V19.5h17v-1.2L19 16.8Z"
      />
    </svg>
  );
}
