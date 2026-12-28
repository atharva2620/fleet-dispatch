"use client";

import {useRef,useState,type PointerEvent} from "react";

type Props={label:string;disabled:boolean;testId:string;onCommit:()=>void};

export function SwipeAction({label,disabled,testId,onCommit}:Props){
  const drag=useRef<{id:number;start:number;width:number;moved:boolean}|null>(null);
  const [distance,move]=useState(0);
  const [active,setActive]=useState(false);
  const [confirm,ask]=useState(false);
  const [ready,arm]=useState(false);
  function reset(){
    drag.current=null;move(0);setActive(false);arm(false);
  }
  function start(e:PointerEvent<HTMLButtonElement>){
    if(disabled||!e.isPrimary||e.button!==0||drag.current)return;
    const button=e.currentTarget;
    const width=button.parentElement!.clientWidth-button.offsetWidth-10;
    if(width<40)return;
    button.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,start:e.clientX,width,moved:false};
    setActive(true);
  }
  function slide(e:PointerEvent<HTMLButtonElement>,release=false){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    const dx=e.clientX-d.start;
    if(Math.abs(dx)>5)d.moved=true;
    const complete=dx>=d.width*.88;
    if(release){
      reset();
      if(!disabled&&complete)onCommit();
      else if(!disabled&&!d.moved)ask(true);
    }else{
      move(Math.max(0,Math.min(dx,d.width)));arm(complete);
    }
  }
  if(confirm)return <div className="slide-confirm">
    <button type="button" className="btn ghost" onClick={()=>ask(false)}>Cancel</button>
    <button disabled={disabled} type="button" className="btn" onClick={()=>{ask(false);onCommit();}}>Confirm {label}</button>
  </div>;
  return <div className={"slide-track"+(active?" dragging":"")+(ready?" ready":"")} data-disabled={disabled}>
    <span className="slide-fill" style={{width:distance+50}}/>
    <span aria-hidden="true">{disabled?"Please wait…":ready?"Release to "+label:"Swipe to "+label}</span>
    <button type="button" aria-label={"Swipe to "+label+". Tap or press Enter to confirm instead."} data-testid={testId}
      disabled={disabled} style={{transform:"translateX("+distance+"px)"}}
      onPointerDown={start} onPointerMove={e=>slide(e)} onPointerUp={e=>slide(e,true)}
      onPointerCancel={reset} onLostPointerCapture={reset} onClick={e=>{if(e.detail===0)ask(true);}}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 6 6 6-6 6m7-12 6 6-6 6"/></svg>
    </button>
  </div>;
}
