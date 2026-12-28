"use client";

import { useEffect, useRef, useState } from "react";

export { ThemedSelect, type SelectOption } from "./FleetSelect";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

export function toDateInput(value: Date) {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

export function ThemedDate({
  value,
  onChange,
  label,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  testId?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const parsed = value ? new Date(`${value}T12:00:00`) : new Date();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => new Date(parsed.getFullYear(), parsed.getMonth(), 1));

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const monthLabel = cursor.toLocaleString(undefined, { month: "long", year: "numeric" });

  return (
    <div className={`themed-date ${open ? "open" : ""}`} ref={rootRef}>
      {label ? <span className="themed-label">{label}</span> : null}
      <button
        type="button"
        className="themed-select-trigger"
        data-testid={testId}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setCursor(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
          setOpen((current) => !current);
        }}
      >
        <span>{value || "—"}</span>
        <span className="themed-caret" aria-hidden="true" />
      </button>
      {open ? (
        <div className="themed-date-menu" role="dialog" aria-label={label}>
          <div className="themed-date-nav">
            <button type="button" className="ghost" onClick={() => setCursor(new Date(year, month - 1, 1))}>
              ‹
            </button>
            <strong>{monthLabel}</strong>
            <button type="button" className="ghost" onClick={() => setCursor(new Date(year, month + 1, 1))}>
              ›
            </button>
          </div>
          <div className="themed-date-grid">
            {["S", "M", "T", "W", "T", "F", "S"].map((day, index) => (
              <span key={`${day}-${index}`} className="themed-date-dow">
                {day}
              </span>
            ))}
            {cells.map((day, index) =>
              day ? (
                <button
                  key={day}
                  type="button"
                  className={value === `${year}-${pad(month + 1)}-${pad(day)}` ? "active" : ""}
                  onClick={() => {
                    onChange(`${year}-${pad(month + 1)}-${pad(day)}`);
                    setOpen(false);
                  }}
                >
                  {day}
                </button>
              ) : (
                <span key={`empty-${index}`} />
              ),
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
