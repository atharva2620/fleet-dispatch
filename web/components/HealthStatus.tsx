"use client";

import { useEffect, useState } from "react";
import { HealthSkeleton } from "@/components/HealthSkeleton";

type HealthPayload = {
  status?: string;
  database?: string;
};

export function HealthStatus() {
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [payload, setPayload] = useState<HealthPayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/health", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as HealthPayload;
        if (cancelled) return;
        setPayload(data);
        setState(response.ok && data.status === "ok" ? "ok" : "error");
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state === "loading") {
    return <HealthSkeleton />;
  }

  return (
    <section className="panel" data-testid="health-status">
      <p className="eyebrow">Foundation health</p>
      <h2>{state === "ok" ? "Stack is ready" : "Stack is not ready"}</h2>
      <p className="muted">
        {state === "ok"
          ? "The backend answered and the database is ready."
          : "Health stays unavailable until the database is ready."}
      </p>
      {payload ? (
        <p className="muted">
          Status {payload.status ?? "unknown"}, database {payload.database ?? "unknown"}.
        </p>
      ) : null}
    </section>
  );
}
