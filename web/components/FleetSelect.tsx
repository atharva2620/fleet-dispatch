"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import "./fleet-select.css";

export type SelectOption = { value: string; label: string; group?: string };

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  label?: string;
  testId?: string;
  disabled?: boolean;
  compact?: boolean;
  icon?: ReactNode;
};

export function ThemedSelect({value, onChange, options, label, testId, disabled, compact, icon}: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState("");
  const searchable = options.length > 8;
  const open = expanded && !disabled && options.length > 0;
  const selected = options.find(o => o.value === value);
  const visible = options.filter(o => !query || [o.label,o.value,o.group].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const index = Math.max(0, visible.findIndex(o => o.value === cursor));
  const active = visible[index];
  const activeId = open && active ? id+"-"+index : undefined;
  const hindi = open && document.documentElement.lang === "hi";

  function show() {
    setQuery("");
    setCursor(value);
    setExpanded(true);
  }
  function close() {
    setExpanded(false);
    trigger.current?.focus({preventScroll:true});
  }
  function choose(option: SelectOption) {
    close();
    onChange(option.value);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const box = panel.current!;
    const button = trigger.current!;
    const viewport = window.visualViewport;
    function position() {
      const rect = button.getBoundingClientRect();
      const width = Math.min(Math.max(rect.width, searchable ? 275 : 194), (viewport?.width ?? innerWidth)-20);
      const bottom = (viewport?.height ?? innerHeight) + (viewport?.offsetTop ?? 0);
      const above = rect.top - (viewport?.offsetTop ?? 0);
      const below = bottom - rect.bottom;
      const up = below < Math.min(320,box.scrollHeight+18) && above > below;
      box.style.width = width+"px";
      box.style.maxHeight = Math.max(82,Math.min(320,(up?above:below)-16))+"px";
      box.style.left = Math.max(10,Math.min(rect.left,innerWidth-width-10))+"px";
      box.style.top = (up ? rect.top-box.offsetHeight-6 : rect.bottom+6)+"px";
      box.style.transformOrigin = up ? "bottom" : "top";
    }
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setExpanded(false);
    }
    box.showPopover?.();
    position();
    search.current?.focus({preventScroll:true});
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(button);
    document.addEventListener("pointerdown", outside,true);
    document.addEventListener("focusin", outside,true);
    window.addEventListener("resize",position);
    window.addEventListener("scroll",position,true);
    viewport?.addEventListener("resize",position);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside,true);
      document.removeEventListener("focusin", outside,true);
      window.removeEventListener("resize",position);
      window.removeEventListener("scroll",position,true);
      viewport?.removeEventListener("resize",position);
    };
  },[open,searchable]);

  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({block:"nearest"});
  },[activeId,query]);

  function keys(e: KeyboardEvent) {
    if(e.nativeEvent.isComposing) return;
    if(e.key==="Tab") {setExpanded(false);return;}
    if(e.key==="Escape" && open) {
      e.stopPropagation();
      e.preventDefault();
      close();
      return;
    }
    if(e.key==="ArrowDown" || e.key==="ArrowUp") {
      e.preventDefault();
      if(!open) return show();
      const next = visible[index+(e.key==="ArrowDown"?1:-1)];
      if(next) setCursor(next.value);
    } else if(open && (e.key==="Enter" || (e.key===" " && !searchable))) {
      e.preventDefault();
      if(active) choose(active);
    } else if(open && !searchable && (e.key==="Home" || e.key==="End")) {
      e.preventDefault();
      setCursor(visible[e.key==="Home"?0:visible.length-1].value);
    } else if(!searchable && e.key.length===1 && e.key.trim() && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const match = options.find(o=>o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if(match) {show();setCursor(match.value);}
    }
  }

  return <div className={"themed-select fleet-select"+(compact?" compact":"")} ref={root} onKeyDown={keys}>
    {label && !compact && <span className="themed-label">{label}</span>}
    <button type="button" ref={trigger} className="themed-select-trigger" data-testid={testId}
      aria-label={label} aria-describedby={id+"-value"} aria-haspopup="listbox" aria-expanded={!!open}
      aria-controls={open?id:undefined} aria-activedescendant={!searchable?activeId:undefined}
      role={searchable?"button":"combobox"} disabled={disabled || !options.length}
      onClick={()=>open?close():show()}>
      {icon}<span id={id+"-value"}>{selected?.label || value || "—"}</span>
      <svg aria-hidden width="16" height="16" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>
    </button>
    {open && <div ref={panel} popover="manual" className="fleet-options">
      {searchable && <input ref={search} role="combobox" autoComplete="off" aria-label={label}
        placeholder={hindi?"खोजें…":"Search options…"} aria-expanded="true" aria-controls={id}
        aria-activedescendant={activeId} value={query} onChange={e=>{setQuery(e.target.value);setCursor("");}}/>}
      <div role="listbox" aria-label={label} id={id}>
        {visible.map((option,i)=><div key={option.value} role="presentation">
          {option.group && option.group!==visible[i-1]?.group && <small>{option.group}</small>}
          <div role="option" id={id+"-"+i} aria-selected={option.value===value} data-current={index===i}
            onMouseDown={e=>e.preventDefault()} onClick={()=>choose(option)}>
            <span>{option.label}</span>
            {option.value===value && <svg aria-hidden width="16" height="16" viewBox="0 0 16 16"><path d="m3 8 3 3 7-7"/></svg>}
          </div>
        </div>)}
      </div>
      {!visible.length && <small role="status">{hindi?"कोई परिणाम नहीं":"No matches"}</small>}
    </div>}
  </div>;
}
