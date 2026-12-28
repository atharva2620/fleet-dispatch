"use client";

export function Bone({ className = "" }: { className?: string }) {
  return <div className={`bone ${className}`} />;
}

export function LoginSkeleton() {
  return (
    <div className="landing landing-skeleton" data-testid="login-skeleton" aria-busy="true">
      <section className="landing-hero">
        <Bone className="bone-kicker" />
        <Bone className="bone-hero" />
        <Bone className="bone-line" />
        <Bone className="bone-button" />
      </section>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="desk" data-testid="dashboard-skeleton" aria-busy="true">
      <Bone className="bone-kicker" />
      <div className="desk-stats">
        <Bone className="bone-stat" />
        <Bone className="bone-stat" />
        <Bone className="bone-stat" />
        <Bone className="bone-stat" />
      </div>
      <div className="desk-grid">
        <Bone className="bone-map" />
        <div className="stack">
          <Bone className="bone-card" />
          <Bone className="bone-card" />
          <Bone className="bone-card" />
        </div>
      </div>
    </div>
  );
}

export function OrdersSkeleton() {
  return (
    <div className="split-view" data-testid="orders-skeleton" aria-busy="true">
      <div className="stack">
        <Bone className="bone-card" />
        <Bone className="bone-card" />
        <Bone className="bone-card" />
        <Bone className="bone-card" />
      </div>
      <div className="stack">
        <Bone className="bone-title" />
        <Bone className="bone-line" />
        <Bone className="bone-card tall" />
      </div>
    </div>
  );
}

export function TrackingSkeleton() {
  return (
    <div className="split-view" data-testid="tracking-skeleton" aria-busy="true">
      <Bone className="bone-map" />
      <div className="stack">
        <Bone className="bone-card" />
        <Bone className="bone-card" />
        <Bone className="bone-card" />
      </div>
    </div>
  );
}

export function FleetSkeleton() {
  return (
    <div className="stack" data-testid="fleet-skeleton" aria-busy="true">
      <Bone className="bone-title" />
      <Bone className="bone-row" />
      <Bone className="bone-row" />
      <Bone className="bone-row" />
      <Bone className="bone-row" />
      <Bone className="bone-row" />
    </div>
  );
}

export function CopilotSkeleton() {
  return (
    <section className="fleet-chat chat-loading" data-testid="copilot-skeleton" aria-busy="true" aria-label="Loading Copilot">
      <div className="chat-top"><Bone className="bone-kicker"/><Bone className="bone-button"/></div>
      <div className="chat-start">
        <Bone className="bone-title"/>
        <Bone className="chat-input-bone"/>
        <div className="chat-chips">{[1,2,3].map(i=><Bone key={i} className="bone-button"/>)}</div>
      </div>
    </section>
  );
}

export function RecommendationsSkeleton() {
  return (
    <div className="stack" data-testid="recommendations-skeleton" aria-busy="true">
      <Bone className="bone-card tall" />
      <Bone className="bone-card tall" />
      <Bone className="bone-card tall" />
    </div>
  );
}

export function ShellSkeleton({ view, navOpen = false }: { view: string; navOpen?: boolean }) {
  return (
    <div className={`ops-shell ${navOpen ? "" : "nav-closed"}`} data-testid="loading-state" aria-busy="true">
      <header className="headbar">
        <div className="headbar-top">
          <Bone className="bone-button" />
          <Bone className="bone-title" />
          <Bone className="bone-input" />
          <Bone className="bone-button" />
        </div>
        <div className="headbar-sub">
          <Bone className="bone-title" />
          <Bone className="bone-input" />
        </div>
      </header>
      <div className="ops-body">
      <aside className={`sidebar ${navOpen ? "open" : "rail"}`}>
        <Bone className="bone-kicker" />
        <Bone className="bone-nav" />
        <Bone className="bone-nav" />
        <Bone className="bone-nav" />
        <Bone className="bone-nav" />
        <Bone className="bone-nav" />
      </aside>
      <div className="ops-main">
        {view === "orders" ? <OrdersSkeleton /> : null}
        {view === "tracking" ? <TrackingSkeleton /> : null}
        {view === "fleet" ? <FleetSkeleton /> : null}
        {view === "recommendations" ? <RecommendationsSkeleton /> : null}
        {view !== "orders" && view !== "tracking" && view !== "fleet" && view !== "recommendations" ? (
          <DashboardSkeleton />
        ) : null}
      </div>
      </div>
    </div>
  );
}
