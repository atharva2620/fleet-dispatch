"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ThemedSelect } from "@/components/Controls";
import { isLocale, isTheme, t, type Locale, type MessageKey, type Theme } from "@/lib/i18n";

export type NotifyPrefs = {
  delay: boolean;
  jobs: boolean;
  signal: boolean;
};

export type DispatchPrefs = {
  mapLabels: boolean;
  rememberScope: boolean;
  defaultFilter: "open" | "active" | "all";
  windowMinutes: number;
};

type PreferencesValue = {
  locale: Locale;
  theme: Theme;
  notify: NotifyPrefs;
  dispatch: DispatchPrefs;
  signedIn: boolean;
  setSignedIn: (signedIn: boolean) => void;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: Theme) => void;
  setNotify: (notify: NotifyPrefs) => void;
  setDispatch: (dispatch: DispatchPrefs) => void;
  tx: (key: MessageKey) => string;
};

const PreferencesContext = createContext<PreferencesValue | null>(null);

const DEFAULT_NOTIFY: NotifyPrefs = { delay: true, jobs: true, signal: true };
const DEFAULT_DISPATCH: DispatchPrefs = {
  mapLabels: true,
  rememberScope: true,
  defaultFilter: "open",
  windowMinutes: 40,
};

function applyDocumentPrefs(locale: Locale, theme: Theme) {
  document.documentElement.lang = locale === "hi" ? "hi" : "en";
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.locale = locale;
}

function readBool(key: string, fallback: boolean) {
  const value = window.localStorage.getItem(key);
  if (value === "1") return true;
  if (value === "0") return false;
  return fallback;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");
  const [theme, setThemeState] = useState<Theme>("dark");
  const [signedIn, setSignedInState] = useState(false);
  const [notify, setNotifyState] = useState<NotifyPrefs>(DEFAULT_NOTIFY);
  const [dispatch, setDispatchState] = useState<DispatchPrefs>(DEFAULT_DISPATCH);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const storedLocale = window.localStorage.getItem("fleet_locale");
      const storedTheme = window.localStorage.getItem("fleet_theme");
      const nextLocale = isLocale(storedLocale) ? storedLocale : "en";
      const nextTheme = isTheme(storedTheme) ? storedTheme : "dark";
      const storedFilter = window.localStorage.getItem("fleet_default_filter");
      setLocaleState(nextLocale);
      setThemeState(nextTheme);
      setNotifyState({
        delay: readBool("fleet_notify_delay", true),
        jobs: readBool("fleet_notify_jobs", true),
        signal: readBool("fleet_notify_signal", true),
      });
      setDispatchState({
        mapLabels: readBool("fleet_map_labels", true),
        rememberScope: readBool("fleet_remember_scope", true),
        defaultFilter: storedFilter === "active" || storedFilter === "all" ? storedFilter : "open",
        windowMinutes: Number(window.localStorage.getItem("fleet_window_min")) || 40,
      });
      applyDocumentPrefs("en", "dark");
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const setSignedIn = useCallback((next: boolean) => {
    setSignedInState(next);
  }, []);

  useEffect(() => {
    if (signedIn) applyDocumentPrefs(locale, theme);
    else applyDocumentPrefs("en", "dark");
  }, [signedIn, locale, theme]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    window.localStorage.setItem("fleet_locale", next);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    window.localStorage.setItem("fleet_theme", next);
  }, []);

  const setNotify = useCallback((next: NotifyPrefs) => {
    setNotifyState(next);
    window.localStorage.setItem("fleet_notify_delay", next.delay ? "1" : "0");
    window.localStorage.setItem("fleet_notify_jobs", next.jobs ? "1" : "0");
    window.localStorage.setItem("fleet_notify_signal", next.signal ? "1" : "0");
  }, []);

  const setDispatch = useCallback((next: DispatchPrefs) => {
    setDispatchState(next);
    window.localStorage.setItem("fleet_map_labels", next.mapLabels ? "1" : "0");
    window.localStorage.setItem("fleet_remember_scope", next.rememberScope ? "1" : "0");
    window.localStorage.setItem("fleet_default_filter", next.defaultFilter);
    window.localStorage.setItem("fleet_window_min", String(next.windowMinutes));
  }, []);

  const value = useMemo<PreferencesValue>(
    () => ({
      locale,
      theme,
      notify,
      dispatch,
      signedIn,
      setSignedIn,
      setLocale,
      setTheme,
      setNotify,
      setDispatch,
      tx: (key) => t(signedIn ? locale : "en", key),
    }),
    [locale, theme, notify, dispatch, signedIn, setSignedIn, setLocale, setTheme, setNotify, setDispatch],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesValue {
  const value = useContext(PreferencesContext);
  if (!value) {
    throw new Error("PreferencesProvider is missing.");
  }
  return value;
}

export function PreferenceControls() {
  const { locale, theme, setLocale, setTheme, tx } = usePreferences();
  return (
    <div className="pref-controls" data-testid="preference-controls">
      <ThemedSelect
        label={tx("theme")}
        testId="theme-select"
        value={theme}
        onChange={(value) => setTheme(value === "light" ? "light" : "dark")}
        options={[
          { value: "dark", label: tx("dark") },
          { value: "light", label: tx("light") },
        ]}
      />
      <ThemedSelect
        label={tx("language")}
        testId="language-select"
        value={locale}
        onChange={(value) => setLocale(value === "hi" ? "hi" : "en")}
        options={[
          { value: "en", label: tx("english") },
          { value: "hi", label: tx("hindi") },
        ]}
      />
    </div>
  );
}
