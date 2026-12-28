"use client";

import { useEffect, useState } from "react";
import { usePreferences } from "./Preferences";
import { Pager, EmptyState } from "./ui";
import { NavIcon } from "./NavIcons";
import "./records.css";

type Links = { openOrder: (id: string) => void; openDriver: (id: string) => void };
type Row = {
  id?: string;
  seq?: number;
  kind?: string;
  action?: string;
  result?: string;
  actor?: string;
  actorName?: string;
  actorKind?: string;
  assignmentId?: string;
  entityId?: string;
  entityType?: string;
  orderId?: string;
  driverId?: string;
  driverName?: string;
  code?: string;
  orderTitle?: string;
  pickupLabel?: string;
  dropoffLabel?: string;
  orderStatus?: string;
  createdAt: string;
  payload?: Record<string, unknown>;
  detail?: Record<string, unknown>;
};
type Summary = { desk?: number; offers?: number; moves?: number; pings?: number; all?: number };
type Page = {
  events?: Row[];
  audit?: Row[];
  page: number;
  total: number;
  totalPages: number;
  until: number;
  summary?: Summary & Record<string, number>;
  actors?: Record<string, number>;
  trails?: Record<string, Row[]>;
};

const actions: Record<string, string> = {
  assign: "Offer sent",
  accept: "Offer accepted",
  reject: "Offer declined",
  expiry: "Offer expired",
  assign_conflict: "Assignment blocked",
  "order.created": "Order created",
  "order.updated": "Order edited",
  "order.eta": "ETA updated",
  "assignment.offered": "Offer sent",
  "assignment.accepted": "Offer accepted",
  "assignment.rejected": "Offer declined",
  "assignment.expired": "Offer expired",
  "assignment.completed": "Job completed",
  "driver.ping": "GPS update",
  assigned: "Driver reserved",
  picked_up: "Picked up",
  delivered: "Delivered",
  created: "Returned to queue",
};

const auditTabs = [
  ["all", "All"],
  ["assign", "Sent"],
  ["accept", "Accepted"],
  ["reject", "Declined"],
  ["expiry", "Expired"],
  ["assign_conflict", "Blocked"],
] as const;

const eventTabs = [
  ["desk", "Dispatch"],
  ["offers", "Offers"],
  ["moves", "Status"],
  ["pings", "GPS"],
  ["all", "All events"],
] as const;

const keyOf = (row: Row) => String(row.seq ?? row.id);

function stamp(value: string) {
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function clock(value: string) {
  return new Date(value).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function title(row: Row) {
  if (row.kind === "order.status") {
    const to = String(row.payload?.to ?? "");
    if (to === "assigned") return "Driver reserved";
    if (to === "picked_up") return "Parcel picked up";
    if (to === "delivered") return "Order delivered";
    if (to === "created") return row.payload?.reason === "expired" ? "Offer timed out" : row.payload?.reason === "rejected" ? "Offer declined" : "Returned to queue";
  }
  const key = row.kind || row.action || "";
  return actions[key] || key.replace(/[._]/g, " ");
}

function story(row: Row) {
  const code = row.code || row.orderId || "this order";
  const driver = row.driverName || row.driverId;
  const route = row.pickupLabel && row.dropoffLabel ? `${row.pickupLabel} to ${row.dropoffLabel}` : "";
  if (row.kind === "order.created") return `${code} was added to the Pune desk${route ? ` for ${route}` : ""}.`;
  if (row.kind === "order.updated") return `${code} details were edited.`;
  if (row.kind === "order.eta") return `${code} ETA moved from ${row.payload?.before} to ${row.payload?.after} minutes.`;
  if (row.kind === "assignment.offered") return `${driver || "A driver"} was offered ${code}. The offer lasts 30 seconds.`;
  if (row.kind === "assignment.accepted") return `${driver || "The driver"} accepted ${code}.`;
  if (row.kind === "assignment.rejected") return `${driver || "The driver"} declined ${code}. The order is waiting again.`;
  if (row.kind === "assignment.expired") return `${driver || "The driver"} did not answer ${code} within 30 seconds.`;
  if (row.kind === "assignment.completed") return `${driver || "The driver"} finished ${code}.`;
  if (row.kind === "order.status") {
    const to = String(row.payload?.to ?? "");
    if (to === "assigned") return `${code} is reserved for ${driver || "a driver"}.`;
    if (to === "picked_up") return `${driver || "The driver"} picked up ${code}${route ? ` at ${row.pickupLabel}` : ""}.`;
    if (to === "delivered") return `${code} was delivered${row.dropoffLabel ? ` at ${row.dropoffLabel}` : ""}.`;
    if (to === "created") return `${code} is waiting for a driver again.`;
  }
  if (row.kind === "driver.ping") {
    const live = row.payload?.acceptedLive ? "Live position" : "History only";
    return `${driver || row.driverId} sent a ${row.payload?.quality || "GPS"} reading. ${live}.`;
  }
  if (row.action === "assign") return `Offer sent for ${code}.`;
  if (row.action === "accept") return `${driver || "The driver"} accepted ${code}.`;
  if (row.action === "reject") return `${driver || "The driver"} declined ${code}.`;
  if (row.action === "expiry") return `The offer for ${code} expired after 30 seconds.`;
  return reason(row) || title(row);
}

function reason(row: Row) {
  const info = row.detail || row.payload || {};
  if (info.note) return String(info.note);
  if (info.reason) return String(info.reason).replaceAll("_", " ");
  if (row.kind === "order.eta") return `ETA ${info.before} → ${info.after} min`;
  if (row.kind === "driver.ping") return `${info.acceptedLive ? "Live position" : "History only"} · ${info.quality} signal`;
  if (row.action === "expiry" || row.kind === "assignment.expired") return "No response within 30 seconds.";
  if (row.action === "assign" || row.kind === "assignment.offered") return "Reserved for a 30-second offer.";
  if (row.action === "reject" || row.kind === "assignment.rejected") return "Driver declined. Order returned to dispatch.";
  if (row.action === "accept" || row.kind === "assignment.accepted") return "Driver accepted the delivery.";
  if (info.from && info.to) return `${String(info.from).replaceAll("_", " ")} → ${String(info.to).replaceAll("_", " ")}`;
  if (row.pickupLabel && row.dropoffLabel) return `${row.pickupLabel} → ${row.dropoffLabel}`;
  return "";
}

function tone(row: Row) {
  const key = `${row.result || ""} ${row.kind || ""} ${row.payload?.to || ""} ${row.payload?.reason || ""}`;
  if (/conflict|reject|expir/.test(key) || row.payload?.quality === "low") return "attention";
  if (/accept|completed|delivered/.test(key)) return "success";
  if (/offer|assigned|created/.test(key)) return "pending";
  return "";
}

const actorTabs = [
  ["all", "Anyone"],
  ["dispatcher", "Dispatch"],
  ["driver", "Drivers"],
  ["system", "System"],
] as const;

const outcomeLabel: Record<string, string> = {
  offered: "Offered",
  accepted: "Accepted",
  rejected: "Declined",
  expired: "Expired",
  conflict: "Blocked",
};

function fullStamp(value: string) {
  return `${new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  })} IST`;
}

function actorRole(row: Row) {
  if (row.actorKind === "system" || row.actor === "system") return "System";
  if (row.actorKind === "driver" || row.actor?.startsWith("drv-")) return "Driver";
  return "Dispatcher";
}

function actorLine(row: Row) {
  if (row.actorKind === "system" || row.actor === "system") return "Automatic check";
  return `${actorRole(row)} · ${row.actor}`;
}

function orderNow(status?: string) {
  if (status === "created") return "Waiting for a driver";
  if (status === "assigned") return "Reserved";
  if (status === "picked_up") return "Picked up";
  if (status === "delivered") return "Delivered";
  return status?.replaceAll("_", " ") || "";
}

function auditSentence(row: Row) {
  const who = row.actorName || row.actor || "Someone";
  const order = row.code || row.orderId || "an order";
  const driver = row.driverName || row.driverId || "a driver";
  if (row.action === "assign") return `${who} sent ${order} to ${driver}.`;
  if (row.action === "accept") return `${who} accepted ${order}.`;
  if (row.action === "reject") return `${who} declined ${order}.`;
  if (row.action === "expiry") return `The offer of ${order} to ${driver} expired.`;
  if (row.action === "assign_conflict") return `${who} could not assign ${order} to ${driver}.`;
  return `${who} recorded ${title(row).toLowerCase()} on ${order}.`;
}

function AuditRecords({ openOrder, openDriver }: Links) {
  const [filter, tab] = useState("all");
  const [who, setWho] = useState("all");
  const [page, goto] = useState(1);
  const [q, query] = useState("");
  const [anchor, freeze] = useState<number | null>(null);
  const [data, show] = useState<Page>();
  const [selected, select] = useState("");
  const [error, fail] = useState(false);
  const [revision, refresh] = useState(0);
  const [time, update] = useState("");
  const [copied, setCopied] = useState(false);
  const live = anchor === null;

  useEffect(() => {
    let active = true;
    let timer = 0;
    const controller = new AbortController();
    async function load() {
      try {
        const params = new URLSearchParams({ page: String(page), pageSize: "12", q, action: filter, who });
        if (anchor !== null) params.set("until", String(anchor));
        const res = await fetch(`/api/backend/dispatcher/audit?${params}`, { cache: "no-store", signal: controller.signal });
        if (res.status === 401) window.dispatchEvent(new Event("fleet:unauthorized"));
        if (!res.ok) throw Error();
        const result: Page = await res.json();
        if (active) {
          show(result);
          fail(false);
          update(fullStamp(new Date().toISOString()));
        }
      } catch {
        if (active) fail(true);
      } finally {
        if (active && live) timer = window.setTimeout(load, 8000);
      }
    }
    timer = window.setTimeout(load, q ? 260 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [filter, who, q, page, anchor, live, revision]);

  const rows = data?.audit || [];
  const trailRows = Object.values(data?.trails || {}).flat();
  const focus = rows.find((row) => keyOf(row) === selected) || trailRows.find((row) => keyOf(row) === selected) || rows[0];
  const trail = focus?.orderId ? data?.trails?.[focus.orderId] || [] : [];
  const filtered = Boolean(q || filter !== "all" || who !== "all");

  function reset() {
    goto(1);
    select("");
    show(undefined);
    fail(false);
    refresh((n) => n + 1);
  }

  function exportRows() {
    const payload = {
      exportedAt: new Date().toISOString(),
      timezone: "Asia/Kolkata",
      filters: { action: filter, who, q, page: data?.page || 1 },
      total: data?.total || 0,
      rows,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pune-audit-${filter}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function copyRecord() {
    if (!focus) return;
    await navigator.clipboard.writeText(JSON.stringify(focus, null, 2));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="audit-desk" data-testid="audit-panel">
      <header className="audit-title">
        <div>
          <h1>Audit</h1>
          <p>Who made each assignment decision, which order it affected, and how it ended. Times are IST.</p>
        </div>
        <div className="audit-tools">
          <small>{error ? "Could not refresh" : time ? `Checked ${time}` : "Checking…"}</small>
          <button type="button" disabled={!data && live} onClick={() => (live ? freeze(data!.until) : (freeze(null), reset()))}>
            {live ? "Pause" : "Resume"}
          </button>
          <button type="button" aria-label="Refresh latest audit records" onClick={() => { freeze(null); reset(); }}>
            Refresh
          </button>
          <button type="button" disabled={!rows.length} onClick={exportRows}>
            Export page
          </button>
        </div>
      </header>

      <div className="audit-kpis">
        {auditTabs.map(([id, label]) => (
          <button key={id} type="button" data-testid={`audit-action-${id}`} aria-pressed={filter === id} onClick={() => { tab(id); reset(); }}>
            <span>{id === "all" ? "All decisions" : label}</span>
            <strong>{data?.summary?.[id] ?? "—"}</strong>
            <small>
              {id === "all" ? "Offers and responses" : id === "assign" ? "Dispatcher sent an offer" : id === "accept" ? "Driver took the job" : id === "reject" ? "Driver refused" : id === "expiry" ? "No answer in 30 seconds" : "Assign was refused"}
            </small>
          </button>
        ))}
      </div>

      {error && (
        <div className="audit-error" role="alert">
          Could not refresh the audit log. <button type="button" onClick={() => refresh((n) => n + 1)}>Retry</button>
        </div>
      )}

      <div className="audit-grid">
        <section className="audit-table">
          <div className="audit-filters">
            <input
              type="search"
              aria-label="Search audit"
              placeholder="Search actor, order, driver or reason"
              value={q}
              maxLength={100}
              onChange={(event) => {
                query(event.target.value);
                reset();
              }}
            />
            <div className="audit-who" role="group" aria-label="Filter by actor">
              {actorTabs.map(([id, label]) => (
                <button key={id} type="button" data-testid={`audit-who-${id}`} aria-pressed={who === id} onClick={() => { setWho(id); reset(); }}>
                  {label}
                  {data && <small>{data.actors?.[id] ?? 0}</small>}
                </button>
              ))}
            </div>
          </div>
          {!data && !error && <div role="status" className="audit-loading">Loading the decision log…</div>}
          {data && !rows.length && (
            <EmptyState
              title={filtered ? "No records match these filters" : "No assignment decisions yet"}
              body={filtered ? "Clear the search or choose another actor or outcome. The log only stores offer decisions." : "A row appears when a dispatcher sends an offer, a driver answers, or an offer expires."}
            />
          )}
          {!!rows.length && (
            <div className="audit-cols" aria-hidden="true">
              <span>When · IST</span>
              <span>Actor</span>
              <span>Action</span>
              <span>Order</span>
              <span>Driver</span>
              <span>Outcome</span>
            </div>
          )}
          {rows.map((row) => (
            <button
              type="button"
              className="audit-row"
              key={keyOf(row)}
              data-testid={`audit-row-${keyOf(row)}`}
              aria-pressed={focus?.id === row.id}
              onClick={() => {
                select(keyOf(row));
                freeze(data!.until);
              }}
            >
              <time dateTime={row.createdAt}>
                {clock(row.createdAt)}
                <small>{stamp(row.createdAt).split(",")[0]}</small>
              </time>
              <span>
                <b>{row.actorName || row.actor}</b>
                <small>{actorRole(row)}</small>
              </span>
              <span>
                <b>{title(row)}</b>
                <small>#{keyOf(row)}</small>
              </span>
              <span>
                <b>{row.code || "—"}</b>
                <small>{row.orderTitle || row.orderId || "No order"}</small>
              </span>
              <span>
                <b>{row.driverName || row.driverId || "—"}</b>
                <small>{row.driverId || "No driver"}</small>
              </span>
              <span className={`audit-outcome ${tone(row)}`}>{outcomeLabel[row.result || ""] || row.result || "Recorded"}</span>
            </button>
          ))}
          {data && data.total > 0 && (
            <Pager page={data.page} totalPages={data.totalPages} total={data.total} onPage={(next) => { freeze(data.until); goto(next); select(""); }} testId="audit-pager" />
          )}
        </section>

        <aside className="audit-detail" id="record-inspect">
          {focus ? (
            <div key={keyOf(focus)}>
              <div className="audit-detail-top">
                <small>RECORD #{keyOf(focus)}</small>
                <span className={`audit-outcome ${tone(focus)}`}>{outcomeLabel[focus.result || ""] || focus.result}</span>
              </div>
              <h2>{auditSentence(focus)}</h2>
              <p className="audit-story">{reason(focus) || "This record stores the assignment decision for later review."}</p>
              <small>{fullStamp(focus.createdAt)}</small>
              <dl>
                <div>
                  <dt>Actor</dt>
                  <dd>
                    {focus.actorName || focus.actor}
                    <small>{actorLine(focus)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Action</dt>
                  <dd>{title(focus)}</dd>
                </div>
                {focus.orderId && (
                  <div>
                    <dt>Order</dt>
                    <dd>
                      <button type="button" onClick={() => openOrder(focus.orderId!)}>{focus.code || focus.orderId} ↗</button>
                      {focus.orderTitle && <small>{focus.orderTitle}</small>}
                    </dd>
                  </div>
                )}
                {focus.driverId && (
                  <div>
                    <dt>Driver</dt>
                    <dd>
                      <button type="button" onClick={() => openDriver(focus.driverId!)}>{focus.driverName || focus.driverId} ↗</button>
                      <small>{focus.driverId}</small>
                    </dd>
                  </div>
                )}
                {focus.assignmentId && (
                  <div>
                    <dt>Assignment</dt>
                    <dd>{focus.assignmentId}</dd>
                  </div>
                )}
                {focus.orderStatus && (
                  <div>
                    <dt>Order now</dt>
                    <dd>{orderNow(focus.orderStatus)}</dd>
                  </div>
                )}
              </dl>
              {focus.pickupLabel && focus.dropoffLabel && (
                <div className="events-route">
                  <span>{focus.pickupLabel}</span>
                  <span>{focus.dropoffLabel}</span>
                </div>
              )}
              {trail.length > 0 && (
                <div className="audit-trail">
                  <strong>Related decisions for {focus.code || "this order"}</strong>
                  {trail.map((item) => (
                    <button
                      type="button"
                      key={keyOf(item)}
                      aria-pressed={keyOf(item) === keyOf(focus)}
                      onClick={() => {
                        select(keyOf(item));
                        freeze(data!.until);
                      }}
                    >
                      <span>{fullStamp(item.createdAt)}</span>
                      <b>{auditSentence(item)}</b>
                    </button>
                  ))}
                </div>
              )}
              <div className="audit-copy">
                <button type="button" onClick={() => void copyRecord()}>{copied ? "Copied" : "Copy JSON"}</button>
              </div>
              <details>
                <summary>Raw record</summary>
                <pre>{JSON.stringify(focus, null, 2)}</pre>
              </details>
            </div>
          ) : (
            <p>Select a decision to see the actor, order, driver, outcome and the rest of that order’s trail.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

export function EventsPanel({ openOrder, openDriver }: Links) {
  const { dispatch } = usePreferences();
  const [filter, tab] = useState(() => {
    try {
      const saved = sessionStorage.getItem("fleet:event-scope");
      if (dispatch.rememberScope && saved && eventTabs.some(([id]) => id === saved)) return saved;
    } catch {}
    return "desk";
  });
  const [page, goto] = useState(1);
  const [q, query] = useState("");
  const [anchor, freeze] = useState<number | null>(null);
  const [data, show] = useState<Page>();
  const [selected, select] = useState("");
  const [error, fail] = useState(false);
  const [revision, refresh] = useState(0);
  const [time, update] = useState("");
  const live = anchor === null;

  useEffect(() => {
    let active = true;
    let timer = 0;
    const controller = new AbortController();
    async function load() {
      try {
        const params = new URLSearchParams({ page: String(page), pageSize: "12", q, scope: filter });
        if (anchor !== null) params.set("until", String(anchor));
        const res = await fetch(`/api/backend/dispatcher/events?${params}`, { cache: "no-store", signal: controller.signal });
        if (res.status === 401) window.dispatchEvent(new Event("fleet:unauthorized"));
        if (!res.ok) throw Error();
        const result: Page = await res.json();
        if (active) {
          show(result);
          fail(false);
          update(clock(new Date().toISOString()));
        }
      } catch {
        if (active) fail(true);
      } finally {
        if (active && live) timer = window.setTimeout(load, 3000);
      }
    }
    timer = window.setTimeout(load, q ? 260 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [filter, q, page, anchor, live, revision]);

  const rows = data?.events || [];
  const focus = rows.find((row) => keyOf(row) === selected) || rows[0];
  const summary = data?.summary;

  function reset() {
    goto(1);
    select("");
    show(undefined);
    fail(false);
    refresh((n) => n + 1);
  }

  function change(id: string) {
    tab(id);
    reset();
    if (dispatch.rememberScope) {
      try {
        sessionStorage.setItem("fleet:event-scope", id);
      } catch {}
    }
  }

  return (
    <div className="events-desk" data-testid="events-panel">
      <header className="events-title">
        <div>
          <h1>Events</h1>
          <p>What changed on the Pune desk, in the order it happened.</p>
        </div>
        <div className="events-live">
          <span className={live && !error ? "on" : ""}>{error ? "Disconnected" : live ? "Live" : "Paused"}</span>
          {time && <small>{time} IST</small>}
          <button type="button" disabled={!data && live} onClick={() => (live ? freeze(data!.until) : (freeze(null), reset()))}>
            {live ? "Pause" : "Resume live"}
          </button>
          <button type="button" aria-label="Refresh latest events" onClick={() => { freeze(null); reset(); }}>
            Refresh
          </button>
        </div>
      </header>

      <div className="events-kpis">
        {(
          [
            ["desk", "Dispatch updates", summary?.desk, "Orders and offers"],
            ["offers", "Driver offers", summary?.offers, "Sent, accepted, declined"],
            ["moves", "Status changes", summary?.moves, "Created through delivered"],
            ["pings", "GPS readings", summary?.pings, "Kept off the dispatch feed"],
          ] as const
        ).map(([id, label, value, hint]) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => change(id)}>
            <span>{label}</span>
            <strong>{value ?? "—"}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>

      {error && (
        <div className="events-error" role="alert">
          Could not refresh events. <button type="button" onClick={() => refresh((n) => n + 1)}>Retry</button>
        </div>
      )}

      <div className="events-grid">
        <section className="events-feed">
          <input
            type="search"
            aria-label="Search events"
            placeholder="Search PN code, driver, place or event"
            value={q}
            maxLength={100}
            onChange={(event) => {
              query(event.target.value);
              reset();
            }}
          />
          <div className="events-tabs">
            {eventTabs.map(([id, label]) => (
              <button key={id} type="button" data-testid={`event-scope-${id}`} aria-pressed={filter === id} onClick={() => change(id)}>
                {label}
              </button>
            ))}
          </div>
          {!data && !error && <div className="events-loading" role="status">Loading dispatch history…</div>}
          {data && !rows.length && (
            <EmptyState
              title={filter === "desk" ? "No dispatch updates yet" : "No matching events"}
              body={filter === "desk" ? "Order and offer changes appear here. GPS stays on the GPS tab so the desk feed stays readable." : "Try another filter or clear the search."}
            />
          )}
          {rows.map((row) => (
            <button
              type="button"
              className="event-row"
              key={keyOf(row)}
              data-testid={`event-${keyOf(row)}`}
              aria-pressed={focus === row}
              onClick={() => {
                select(keyOf(row));
                freeze(data!.until);
              }}
            >
              <i className={tone(row)}>
                <NavIcon name={row.kind === "driver.ping" ? "tracking" : row.entityType === "assignment" ? "orders" : "events"} />
              </i>
              <span>
                <b>{title(row)}</b>
                <small>
                  {row.code || row.driverId || "Record"}
                  {row.orderTitle ? ` · ${row.orderTitle}` : ""}
                </small>
                <em>{reason(row) || story(row)}</em>
              </span>
              <span className="event-who">
                {row.driverName || row.driverId || "Desk"}
                <small>{row.driverId || "Pune"}</small>
              </span>
              <time>
                {clock(row.createdAt)}
                <small>{stamp(row.createdAt).split(",")[0]}</small>
              </time>
            </button>
          ))}
          {data && data.total > 0 && (
            <Pager
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              onPage={(next) => {
                freeze(data.until);
                goto(next);
                select("");
              }}
              testId="events-pager"
            />
          )}
        </section>

        <aside className="events-detail" id="record-inspect">
          {focus ? (
            <div key={keyOf(focus)}>
              <div className="events-detail-top">
                <small>EVENT #{keyOf(focus)}</small>
                <span className={`events-tag ${tone(focus)}`}>{title(focus)}</span>
              </div>
              <h2>{focus.code || focus.driverName || title(focus)}</h2>
              <p className="events-story">{story(focus)}</p>
              <small>{stamp(focus.createdAt)} IST</small>
              {focus.pickupLabel && focus.dropoffLabel && (
                <div className="events-route">
                  <span>{focus.pickupLabel}</span>
                  <span>{focus.dropoffLabel}</span>
                </div>
              )}
              <dl>
                {focus.orderId && (
                  <div>
                    <dt>Order</dt>
                    <dd>
                      <button type="button" onClick={() => openOrder(focus.orderId!)}>
                        {focus.code || focus.orderId} ↗
                      </button>
                    </dd>
                  </div>
                )}
                {focus.driverId && (
                  <div>
                    <dt>Driver</dt>
                    <dd>
                      <button type="button" onClick={() => openDriver(focus.driverId!)}>
                        {focus.driverName || focus.driverId} ↗
                      </button>
                      <small>{focus.driverId}</small>
                    </dd>
                  </div>
                )}
                {focus.orderStatus && (
                  <div>
                    <dt>Current status</dt>
                    <dd>{focus.orderStatus.replaceAll("_", " ")}</dd>
                  </div>
                )}
                {focus.kind === "driver.ping" && (
                  <>
                    <div>
                      <dt>Coordinates</dt>
                      <dd>
                        {Number(focus.payload?.lat).toFixed(5)}, {Number(focus.payload?.lng).toFixed(5)}
                      </dd>
                    </div>
                    <div>
                      <dt>Signal</dt>
                      <dd>{String(focus.payload?.quality || "unknown")}</dd>
                    </div>
                  </>
                )}
              </dl>
              <details>
                <summary>Raw record</summary>
                <pre>{JSON.stringify(focus, null, 2)}</pre>
              </details>
              {live && <p className="events-hint">Selecting a row pauses the live feed so the record stays still.</p>}
            </div>
          ) : (
            <p>Select an event to see the order, driver and what changed.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

export function AuditPanel(props: Links) {
  return <AuditRecords {...props} />;
}
