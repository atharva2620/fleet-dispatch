"use client";

import { useEffect, useState } from "react";
import { HealthSkeleton } from "@/components/HealthSkeleton";
import { HealthStatus } from "@/components/HealthStatus";
import { LoginForm } from "@/components/LoginForm";

type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: "dispatcher" | "driver";
  driverId: string | null;
};

export function SessionHome() {
  const [state, setState] = useState<"loading" | "anon" | "ready">("loading");
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    void fetch("/api/backend/auth/session", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          setState("anon");
          return;
        }
        const data = (await response.json()) as { user: SessionUser };
        setUser(data.user);
        setState("ready");
      })
      .catch(() => setState("anon"));
  }, []);

  async function logout() {
    await fetch("/api/backend/auth/logout", { method: "POST", credentials: "include" });
    setUser(null);
    setState("anon");
  }

  if (state === "loading") return <HealthSkeleton />;
  if (state === "anon" || !user) return <LoginForm />;

  return (
    <>
      <section className="panel" data-testid="session-panel">
        <p className="eyebrow">{user.role}</p>
        <h2>{user.name}</h2>
        <p className="muted">
          Signed in as {user.username}
          {user.driverId ? ` for ${user.driverId}` : ""}.
        </p>
        <button type="button" data-testid="logout" onClick={() => void logout()}>
          Log out
        </button>
      </section>
      <HealthStatus />
    </>
  );
}
