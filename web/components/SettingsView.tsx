"use client";

import { useState, type ReactNode } from "react";
import { usePreferences } from "./Preferences";
import { confirmAction } from "@/lib/confirmAction";
import { NavIcon } from "./NavIcons";
import "./records.css";

function Switch({
  title,
  help,
  value,
  set,
}: {
  title: string;
  help: string;
  value: boolean;
  set: (value: boolean) => void;
}) {
  return (
    <button type="button" className="settings-switch" role="switch" aria-checked={value} aria-label={title} onClick={() => set(!value)}>
      <i aria-hidden="true" />
    </button>
  );
}

function Choice({
  label,
  testId,
  value,
  options,
  onChange,
}: {
  label: string;
  testId: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="settings-choice" role="group" aria-label={label} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Row({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <div>
        <b>{title}</b>
        {help && <small>{help}</small>}
      </div>
      <div className="settings-control">{children}</div>
    </div>
  );
}

export function SettingsView({
  username,
  role,
  driverId,
  logout,
  name,
}: {
  username: string;
  role: "dispatcher" | "driver";
  driverId?: string | null;
  logout?: () => void;
  name: string;
}) {
  const { tx, theme, locale, notify, dispatch, setNotify, setDispatch, setLocale, setTheme } = usePreferences();
  const [saved, setSaved] = useState<"idle" | "saved" | "restored">("idle");
  const [section, setSection] = useState("account");
  const desk = role === "dispatcher";
  const sections = desk
    ? ([
        ["account", tx("settingsAccount")],
        ["appearance", tx("appearance")],
        ["notifications", tx("notifications")],
        ["dispatch", tx("dispatchPrefs")],
        ["reset", tx("settingsReset")],
      ] as const)
    : ([
        ["account", tx("settingsAccount")],
        ["appearance", tx("appearance")],
        ["reset", tx("settingsReset")],
      ] as const);

  function mark(kind: "saved" | "restored" = "saved") {
    setSaved(kind);
  }

  function jump(id: string) {
    setSection(id);
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function reset() {
    const ok = await confirmAction(
      "Restore default settings?",
      desk
        ? "Restore dark mode, English, all alerts, map labels and the Open order filter in this browser. Saved orders and activity will stay intact."
        : "Restore dark mode and English in this browser. Your vehicle and trip history will stay intact.",
      tx("settingsRestore"),
    );
    if (!ok) return;
    setTheme("dark");
    setLocale("en");
    if (desk) {
      setNotify({ delay: true, jobs: true, signal: true });
      setDispatch({ ...dispatch, mapLabels: true, rememberScope: true, defaultFilter: "open" });
      sessionStorage.removeItem("fleet:event-scope");
    }
    mark("restored");
  }

  return (
    <div className="settings-desk" data-testid="settings-view">
      <header className="settings-title">
        <div>
          <h1>{tx("settings")}</h1>
          <p>{desk ? tx("settingsLead") : tx("settingsLeadDriver")}</p>
        </div>
        <small role="status">{saved === "restored" ? tx("settingsRestored") : saved === "saved" ? tx("settingsSaved") : tx("settingsIdle")}</small>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label={tx("settings")}>
          {sections.map(([id, label]) => (
            <button key={id} type="button" data-testid={`settings-nav-${id}`} aria-current={section === id ? "page" : undefined} onClick={() => jump(id)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="settings-main">
          <section className="settings-card" id="settings-account">
            <div className="settings-card-head">
              <h2>
                <NavIcon name="settings" />
                {tx("settingsAccount")}
              </h2>
              <p>{tx("settingsAccountLead")}</p>
            </div>
            <div className="settings-person">
              <span>{name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>
              <div>
                <b>{name}</b>
                <small>@{username}</small>
              </div>
            </div>
            <dl className="settings-facts">
              <div>
                <dt>{tx("settingsUsername")}</dt>
                <dd>{username}</dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{desk ? tx("roleDispatcher") : tx("roleDriver")}</dd>
              </div>
              {!desk && driverId && (
                <div>
                  <dt>{tx("settingsDriverId")}</dt>
                  <dd>{driverId}</dd>
                </div>
              )}
              <div>
                <dt>{tx("settingsCity")}</dt>
                <dd>
                  {tx("city")}
                  <small>{tx("settingsLocked")}</small>
                </dd>
              </div>
              <div>
                <dt>{tx("settingsTimezone")}</dt>
                <dd>
                  India · IST
                  <small>{tx("settingsLocked")}</small>
                </dd>
              </div>
            </dl>
            <button type="button" className="settings-logout" onClick={logout}>
              {tx("logout")}
            </button>
          </section>

          <section className="settings-card" id="settings-appearance">
            <div className="settings-card-head">
              <h2>
                <NavIcon name="settings" />
                {tx("appearance")}
              </h2>
              <p>{tx("settingsAppearanceLead")}</p>
            </div>
            <div data-testid="preference-controls">
              <Row title={tx("theme")} help={tx("settingsThemeHelp")}>
                <Choice
                  label={tx("theme")}
                  testId="theme-select"
                  value={theme}
                  options={[
                    { value: "dark", label: tx("dark") },
                    { value: "light", label: tx("light") },
                  ]}
                  onChange={(value) => {
                    setTheme(value === "light" ? "light" : "dark");
                    mark();
                  }}
                />
              </Row>
              <Row title={tx("language")} help={tx("settingsLanguageHelp")}>
                <Choice
                  label={tx("language")}
                  testId="language-select"
                  value={locale}
                  options={[
                    { value: "en", label: tx("english") },
                    { value: "hi", label: tx("hindi") },
                  ]}
                  onChange={(value) => {
                    setLocale(value === "hi" ? "hi" : "en");
                    mark();
                  }}
                />
              </Row>
            </div>
          </section>

          {desk && (
            <>
              <section className="settings-card" id="settings-notifications">
                <div className="settings-card-head">
                  <h2>
                    <NavIcon name="events" />
                    {tx("notifications")}
                  </h2>
                  <p>{tx("settingsNotifyLead")}</p>
                </div>
                <Row title={tx("settingsJobs")} help={tx("settingsJobsHelp")}>
                  <Switch
                    title={tx("settingsJobs")}
                    help={tx("settingsJobsHelp")}
                    value={notify.jobs}
                    set={(jobs) => {
                      setNotify({ ...notify, jobs });
                      mark();
                    }}
                  />
                </Row>
                <Row title={tx("settingsDelay")} help={tx("settingsDelayHelp")}>
                  <Switch
                    title={tx("settingsDelay")}
                    help={tx("settingsDelayHelp")}
                    value={notify.delay}
                    set={(delay) => {
                      setNotify({ ...notify, delay });
                      mark();
                    }}
                  />
                </Row>
                <Row title={tx("settingsSignal")} help={tx("settingsSignalHelp")}>
                  <Switch
                    title={tx("settingsSignal")}
                    help={tx("settingsSignalHelp")}
                    value={notify.signal}
                    set={(signal) => {
                      setNotify({ ...notify, signal });
                      mark();
                    }}
                  />
                </Row>
              </section>

              <section className="settings-card" id="settings-dispatch">
                <div className="settings-card-head">
                  <h2>
                    <NavIcon name="tracking" />
                    {tx("dispatchPrefs")}
                  </h2>
                  <p>{tx("settingsDispatchLead")}</p>
                </div>
                <Row title={tx("settingsMap")} help={tx("settingsMapHelp")}>
                  <Switch
                    title={tx("settingsMap")}
                    help={tx("settingsMapHelp")}
                    value={dispatch.mapLabels}
                    set={(mapLabels) => {
                      setDispatch({ ...dispatch, mapLabels });
                      mark();
                    }}
                  />
                </Row>
                <Row title={tx("settingsRemember")} help={tx("settingsRememberHelp")}>
                  <Switch
                    title={tx("settingsRemember")}
                    help={tx("settingsRememberHelp")}
                    value={dispatch.rememberScope}
                    set={(rememberScope) => {
                      setDispatch({ ...dispatch, rememberScope });
                      if (!rememberScope) sessionStorage.removeItem("fleet:event-scope");
                      mark();
                    }}
                  />
                </Row>
                <Row title={tx("defaultOrderFilter")} help={tx("settingsFilterHelp")}>
                  <Choice
                    label={tx("defaultOrderFilter")}
                    testId="default-filter-select"
                    value={dispatch.defaultFilter}
                    options={[
                      { value: "open", label: tx("filterOpen") },
                      { value: "active", label: tx("filterActive") },
                      { value: "all", label: tx("filterAll") },
                    ]}
                    onChange={(value) => {
                      setDispatch({ ...dispatch, defaultFilter: value === "active" || value === "all" ? value : "open" });
                      mark();
                    }}
                  />
                </Row>
              </section>
            </>
          )}

          <section className="settings-card settings-reset" id="settings-reset">
            <div className="settings-card-head">
              <h2>{tx("settingsReset")}</h2>
              <p>{tx("settingsResetLead")}</p>
            </div>
            <button type="button" className="settings-restore" onClick={() => void reset()}>
              {tx("settingsRestore")}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
