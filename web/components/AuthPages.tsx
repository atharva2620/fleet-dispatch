"use client";

import Link from "next/link";

import { FormEvent, useEffect, useState, type ReactNode } from "react";
import { BrandMark } from "@/components/Brand";
import { usePreferences } from "@/components/Preferences";
import { LoginSkeleton } from "@/components/Skeletons";

type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: "dispatcher" | "driver";
  driverId: string | null;
};

function AuthChrome({
  kicker,
  title,
  lead,
  children,
}: {
  kicker: string;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  const { tx } = usePreferences();
  return (
    <div className="auth-page">
      <header className="landing-top">
        <Link className="landing-brand" href="/">
          <BrandMark size={28} />
          <strong>{tx("product")}</strong>
        </Link>
        <div className="landing-top-actions">
          <a className="landing-text-link" href="/signin">
            {tx("signIn")}
          </a>
          <a className="landing-signin" href="/signup">
            {tx("signUp")}
          </a>
        </div>
      </header>
      <main className="auth-shell">
        <section className="auth-visual">
          <BrandMark size={56} />
          <p className="landing-kicker">{kicker}</p>
          <h1>{title}</h1>
          <p>{lead}</p>
          <div className="auth-map-card">
            <strong>PN-2112</strong>
            <span>Amar Battery, Hadapsar</span>
            <em>Waiting for a driver</em>
          </div>
          <div className="auth-visual-meta">
            <span>{tx("city")}</span>
            <span>50 {tx("landStatDrivers").toLowerCase()}</span>
            <span>6 {tx("landStatZones").toLowerCase()}</span>
          </div>
        </section>
        <section className="auth-panel">{children}</section>
      </main>
    </div>
  );
}

function useGuestOnly() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void fetch("/api/backend/auth/session", { credentials: "include", cache: "no-store" })
      .then((response) => {
        if (response.ok) window.location.replace("/");
        else setReady(true);
      })
      .catch(() => setReady(true));
  }, []);
  return ready;
}

export function SignInPage() {
  const { tx } = usePreferences();
  const ready = useGuestOnly();
  const [username, setUsername] = useState("dispatcher");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/backend/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username, password }),
      });
      const data = (await response.json()) as { user?: SessionUser; error?: string };
      if (!response.ok || !data.user) throw new Error(data.error || tx("loginFailed"));
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("loginFailed"));
      setBusy(false);
    }
  }

  if (!ready || busy) return <LoginSkeleton />;

  return (
    <AuthChrome kicker={tx("landHeroKicker")} title={tx("signInHeadline")} lead={tx("signInLead")}>
      <form className="auth-card" data-testid="login-form" onSubmit={(event) => void onSubmit(event)}>
        <p className="eyebrow">{tx("product")}</p>
        <h2>{tx("signInTitle")}</h2>
        <p className="muted">{tx("signInFormLead")}</p>
        <div className="auth-hints">
          <span>{tx("loginDispatchHint")}</span>
          <span>{tx("loginDriverHint")}</span>
        </div>
        <label>
          {tx("username")}
          <input
            data-testid="login-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          {tx("password")}
          <span className="auth-password">
            <input
              data-testid="login-password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
            <button type="button" onClick={() => setShowPassword((value) => !value)}>
              {showPassword ? tx("hidePassword") : tx("showPassword")}
            </button>
          </span>
        </label>
        {error ? (
          <p className="failure-copy" data-testid="login-error">
            {error}
          </p>
        ) : null}
        <button className="primary auth-submit" type="submit" data-testid="login-submit">
          {tx("signIn")}
        </button>
        <p className="auth-switch">
          {tx("needAccount")} <a href="/signup">{tx("signUp")}</a>
        </p>
      </form>
    </AuthChrome>
  );
}

export function SignUpPage() {
  const { tx } = usePreferences();
  const ready = useGuestOnly();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [role, setRole] = useState<"dispatcher" | "driver">("dispatcher");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError(tx("passwordMismatch"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/backend/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name, username, password, role }),
      });
      const data = (await response.json()) as { user?: SessionUser; error?: string };
      if (!response.ok || !data.user) throw new Error(data.error || tx("signupFailed"));
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("signupFailed"));
      setBusy(false);
    }
  }

  if (!ready || busy) return <LoginSkeleton />;

  return (
    <AuthChrome kicker={tx("landHeroKicker")} title={tx("signUpTitle")} lead={tx("signUpLead")}>
      <form className="auth-card" data-testid="signup-form" onSubmit={(event) => void onSubmit(event)}>
        <p className="eyebrow">{tx("product")}</p>
        <h2>{tx("signUpTitle")}</h2>
        <p className="muted">{tx("signUpLead")}</p>
        <label>
          {tx("fullName")}
          <input
            data-testid="signup-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            required
          />
        </label>
        <label>
          {tx("username")}
          <input
            data-testid="signup-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <div className="auth-pair">
          <label>
            {tx("password")}
            <span className="auth-password">
              <input
                data-testid="signup-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                required
              />
              <button type="button" onClick={() => setShowPassword((value) => !value)}>
                {showPassword ? tx("hidePassword") : tx("showPassword")}
              </button>
            </span>
          </label>
          <label>
            {tx("confirmPassword")}
            <input
              data-testid="signup-confirm"
              type={showPassword ? "text" : "password"}
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
        </div>
        <div className="auth-role-grid" role="radiogroup" aria-label={tx("accountRole")}>
          <button
            type="button"
            className={role === "dispatcher" ? "on" : ""}
            onClick={() => setRole("dispatcher")}
          >
            <strong>{tx("roleDispatcher")}</strong>
            <span>{tx("loginDispatchHint")}</span>
          </button>
          <button type="button" className={role === "driver" ? "on" : ""} onClick={() => setRole("driver")}>
            <strong>{tx("roleDriver")}</strong>
            <span>{tx("loginDriverHint")}</span>
          </button>
        </div>
        {error ? (
          <p className="failure-copy" data-testid="signup-error">
            {error}
          </p>
        ) : null}
        <button className="primary auth-submit" type="submit" data-testid="signup-submit">
          {tx("createAccount")}
        </button>
        <p className="auth-switch">
          {tx("alreadyHaveAccount")} <a href="/signin">{tx("signIn")}</a>
        </p>
      </form>
    </AuthChrome>
  );
}
