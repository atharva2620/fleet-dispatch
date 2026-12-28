"use client";

import { confirmAction } from "@/lib/confirmAction";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { usePreferences } from "@/components/Preferences";
import { CopilotSkeleton } from "@/components/Skeletons";
import { ThemedSelect } from "./Controls";
import "./conversation.css";

type CopilotAnswer = {
  status: "answered" | "unknown" | "timeout";
  source: "local-rules" | "model";
  answer: string;
  citedIds: string[];
  timeoutMs: number;
  focus?: Focus;
  offers?: Offer[];
};

type Focus = {driverId?:string; orderId?:string; orderIds?:string[]; driverIds?:string[]};
type Offer = {orderId:string; code:string; title:string; driverId:string; driverName:string; version:string};

type Candidate = {driverId:string; distanceKm:number; reasons:string[]};
type ChatTurn = {
  ranking?: { orderId:string; code:string; candidates:Candidate[] };

  id: string;
  role: "user" | "assistant";
  text: string;
  question?: string;
  result?: CopilotAnswer;
  sent?: boolean;
  error?: string;
};

type FactPack = {
  generatedAt: string;
  drivers: { id: string; busy: boolean; stale: boolean; zoneName: string | null }[];
  orders: { id: string; code: string; title: string; deadline:string; status: string; late: boolean; zoneName: string | null }[];
  zones: { id: string; name: string; driverCount: number; orderCount: number }[];
};

function RequestStatus({label}:{label:string}) {
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{
    const start=performance.now();
    const timer=setInterval(()=>setElapsed((performance.now()-start)/1000),100);
    return ()=>clearInterval(timer);
  },[]);
  return <div className="chat-wait">
    <svg aria-hidden width="22" height="22" viewBox="0 0 24 24">
      {Array.from({length:10},(_,i)=><circle key={i} cx="12" cy="3" r="1.65" transform={"rotate("+i*36+" 12 12)"} style={{animationDelay:(i-10)*100+"ms"}}/>)}
    </svg>
    <span role="status">{label}</span><small aria-hidden>{elapsed.toFixed(1)}s</small>
  </div>;
}

function AnswerBody({ text }: { text: string }) {
  const board=text.match(/^(The Pune desk has [^.]+\.) (zone-.+)\.$/);
  if(board) {
    const rows=board[2].split("; ").map(row=>row.match(/^zone-([a-z-]+) has (\d+) drivers and (\d+) open orders$/));
    if(rows.every(row=>row!==null)) return <>
      <p>{board[1]}</p>
      <table className="chat-zones"><thead><tr><th>Zone</th><th>Drivers</th><th>Open orders</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row[1]}><td>{row[1].replaceAll("-"," ")}</td><td>{row[2]}</td><td>{row[3]}</td></tr>)}</tbody>
      </table>
    </>;
  }
  if (text.includes("\n")) {
    const blocks: (string | string[])[] = [];
    for (const line of text.split("\n").filter(Boolean)) {
      const last = blocks.at(-1);
      if (!line.startsWith("- ")) blocks.push(line);
      else if (Array.isArray(last)) last.push(line.slice(2));
      else blocks.push([line.slice(2)]);
    }
    return <div className="copilot-answer-list">{blocks.map((block, i) => Array.isArray(block)
      ? <ul key={i}>{block.map((item) => <li key={item}>{item}</li>)}</ul> : <p key={i}>{block}</p>)}</div>;
  }
  if (!text.includes("; ")) return <p>{text}</p>;
  const splitAt = text.indexOf(": ");
  const head = splitAt >= 0 ? text.slice(0, splitAt) : "";
  const items = (splitAt >= 0 ? text.slice(splitAt + 2) : text)
    .replace(/\.$/, "")
    .split("; ")
    .map((item) => item.trim())
    .filter(Boolean);
  return (
    <div className="copilot-answer-list">
      {head ? <p>{head}</p> : null}
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

const icons = {
  send:"M12 20V4m-7 7 7-7 7 7",
  new:"M13 5H6a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-7 M10 14l1-4 8-8 3 3-8 8-4 1Z",
  copy:"M9 9h12v12H9z M15 6V3H3v12h3",
  retry:"M3 11a9 9 0 1 1 2 7M3 4v7h7",
  check:"m4 12 5 5L20 6",
  pin:"M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  clock:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2",
  drivers:"M15 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1",
  report:"M4 19V9m6 10V4m6 15v-6m5 6H2",
  box:"M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10",
  down:"m6 9 6 6 6-6",
  edit:"m4 16 13-13 4 4L8 20l-5 1zM14 6l4 4",
};
function Icon({name}:{name:keyof typeof icons}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={icons[name]}/></svg>;
}

function pause(ms:number,signal:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted();
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve();},ms);
    signal.addEventListener("abort",abort,{once:true});
  });
}

async function requestAnswer(text:string, facts:FactPack|null, signal:AbortSignal, unknown:string, focus:Focus={}):Promise<ChatTurn> {
  const requested=/^(?:recommend|suggest|find) drivers for (.+?)\??$/i.exec(text);
  const order=requested && facts?.orders.find(o=>o.status==="created" && (o.code.toLowerCase()===requested[1].toLowerCase() || o.id===requested[1]));
  const response=await fetch(order ? "/api/backend/dispatcher/orders/"+encodeURIComponent(order.id)+"/suggestions" : "/api/backend/dispatcher/copilot",
    order ? {cache:"no-store",signal} : {method:"POST",signal,headers:{"Content-Type":"application/json"},body:JSON.stringify({question:text,focus})});
  if(response.status===401) {
    window.dispatchEvent(new Event("fleet:unauthorized"));
    throw new Error("Sign in required.");
  }
  const data=await response.json();
  if(!response.ok && data.status!=="timeout") throw new Error(data.error || "Could not reach dispatch. Try again.");
  const turn={id:"a-"+Date.now(),role:"assistant" as const,question:text};
  if(order) {
    const candidates:Candidate[]=data.suggestions;
    const answer=candidates.length ? "Top drivers for "+order.code+": "+candidates.map(row=>row.driverId+" — "+row.reasons.join(", ")).join("; ") : "No eligible drivers are available.";
    return {...turn,text:answer,ranking:{orderId:order.id,code:order.code,candidates},
      result:{status:"answered",source:"local-rules",answer,citedIds:[order.id,...candidates.map(row=>row.driverId)],timeoutMs:0,focus:{orderId:order.id,driverId:candidates[0]?.driverId,driverIds:candidates.map(row=>row.driverId)}}};
  }
  const explained=String(data.answer||"").replace(/^unknown:\s*/i,"").trim();
  const shown=explained && !/^unknown\.?$/i.test(explained) ? explained : unknown;
  return {...turn,text:shown,result:data};
}

export function DispatcherCopilot({onOrder,account}:{onOrder:(id:string)=>void;account:string}) {
  const {tx,locale}=usePreferences();
  const hi=locale==="hi";
  const key="fleet_copilot:"+account;
  const [turns,setTurns]=useState<ChatTurn[]>(()=>{
    try {
      const saved=JSON.parse(sessionStorage.getItem(key)||"[]");
      return Array.isArray(saved)?saved:[];
    } catch {return [];}
  });
  const [facts,setFacts]=useState<FactPack|null>(null);
  const [failed,setFailed]=useState(false);
  const [question,setQuestion]=useState("");
  const [zoneId,setZoneId]=useState("");
  const [pending,setPending]=useState("");
  const [partial,setPartial]=useState("");
  const [copied,setCopied]=useState("");
  const [below,setBelow]=useState(false);
  const active=useRef<AbortController|null>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const thread=useRef<HTMLDivElement>(null);
  const follow=useRef(true);
  const panel=useRef<HTMLDetailsElement>(null);
  const busy=Boolean(pending);
  const empty=!turns.length;
  const loaded=Boolean(facts);
  const zone=facts?.zones.find(z=>z.id===zoneId) ?? facts?.zones[0];
  const open=facts?.orders.filter(o=>o.status!=="delivered")??[];
  const waiting=open.filter(o=>o.status==="created").sort((a,b)=>Date.parse(a.deadline)-Date.parse(b.deadline))[0];
  const latest=turns.at(-1);

  useEffect(()=>{
    try {sessionStorage.setItem(key,JSON.stringify(turns.slice(-40)));} catch { /* Private browsing */ }
  },[turns,key]);

  useEffect(()=>{
    const controller=new AbortController();
    let timer:number;
    async function refresh(){
      try {
        const response=await fetch("/api/backend/dispatcher/facts",{signal:controller.signal,cache:"no-store"});
        if(response.status===401) window.dispatchEvent(new Event("fleet:unauthorized"));
        if(!response.ok) throw new Error();
        const pack:FactPack=await response.json();
        setFacts(pack);
        setFailed(false);
      } catch {if(!controller.signal.aborted) setFailed(true);}
      if(!controller.signal.aborted) timer=window.setTimeout(refresh,8000);
    }
    void refresh();
    function close(event:Event){
      if(panel.current && !panel.current.contains(event.target as Node)) panel.current.open=false;
    }
    document.addEventListener("pointerdown",close);
    return ()=>{
      document.removeEventListener("pointerdown",close);
      window.clearTimeout(timer);
      controller.abort();
      active.current?.abort();
      active.current=null;
    };
  },[]);

  useEffect(()=>{
    if(thread.current && follow.current) thread.current.scrollTop=thread.current.scrollHeight;
  },[turns,partial,pending,loaded,failed]);

  useEffect(()=>{
    if(input.current){
      input.current.style.height="auto";
      input.current.style.height=input.current.scrollHeight+"px";
    }
  },[question,loaded,failed]);

  async function ask(raw:string) {
    const text=raw.trim();
    if(!text || active.current) return;
    const request=new AbortController();
    active.current=request;
    const {signal}=request;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    follow.current=true;
    setBelow(false);
    setTurns(old=>[...old,{id:"u-"+Date.now(),role:"user",text}]);
    setQuestion("");
    setPending(/drivers for/i.test(text)?"Comparing drivers…":hi?"लाइव डेटा देख रहे हैं…":"Checking dispatch data…");
    if(panel.current) panel.current.open=false;
    const timeout=window.setTimeout(()=>request.abort("timeout"),20000);
    try {
      const focus=[...turns].reverse().find(turn=>turn.result?.focus)?.result?.focus;
      const [answer]=await Promise.all([requestAnswer(text,facts,signal,tx("copilotUnknown"),focus),pause(reduced?0:750,signal)]);
      clearTimeout(timeout);
      if(!reduced && !answer.ranking && answer.result?.status==="answered"){
        const parts=answer.text.split(" zone-")[0].match(/\S+\s*/g)??[];
        const step=Math.max(1,Math.ceil(parts.length/36));
        for(let i=step;i<parts.length;i+=step){
          setPartial(parts.slice(0,i).join(""));
          await pause(46,signal);
        }
      }
      signal.throwIfAborted();
      setTurns(old=>[...old,answer]);
    } catch(error) {
      if(active.current!==request) return;
      const message=signal.aborted ? signal.reason==="timeout"?"The request timed out. Try again.":"Response stopped." :
        error instanceof Error?error.message:"Could not load a response.";
      setTurns(old=>[...old,{id:"a-"+Date.now(),role:"assistant",text:message,error:message,question:text}]);
    } finally {
      clearTimeout(timeout);
      if(active.current===request){
        active.current=null;
        setPartial("");
        setPending("");
      }
    }
  }

  async function sendOffers(turn:ChatTurn){
    const offers=turn.result?.offers??[];
    if(!offers.length || active.current) return;
    const count=offers.length===1?"1 offer":offers.length+" offers";
    if(!await confirmAction("Send "+count+"?",offers.map(o=>o.code+" to "+o.driverName+" "+o.driverId).join(", ")+". Each driver has 30 seconds to accept.","Send "+count)) return;
    if(active.current) return;
    const request=new AbortController();
    active.current=request;
    setPending("Sending "+count+"…");
    setTurns(old=>old.map(row=>row.id===turn.id?{...row,sent:true}:row));
    const lines:string[]=[];
    for(const o of offers){
      try {
        const response=await fetch("/api/backend/dispatcher/orders/"+encodeURIComponent(o.orderId)+"/assign",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({driverId:o.driverId,version:o.version,idempotencyKey:"copilot-"+turn.id+"-"+o.orderId})});
        if(response.status===401) window.dispatchEvent(new Event("fleet:unauthorized"));
        const data=await response.json();
        lines.push(o.code+": "+(response.ok?"offer sent to "+o.driverName+" "+o.driverId:"not sent. "+(data.error||"Dispatch refused it.")));
      } catch {lines.push(o.code+": could not confirm. Check Orders before trying again.");}
    }
    if(active.current===request){active.current=null;setPending("");}
    setTurns(old=>[...old,{id:"a-"+Date.now(),role:"assistant",text:"Results:\n"+lines.map(line=>"- "+line).join("\n")}]);
  }

  function submit(event:FormEvent){event.preventDefault();void ask(question);}
  function onKey(event:KeyboardEvent<HTMLTextAreaElement>){
    if(event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing){
      event.preventDefault(); void ask(question);
    }
  }
  async function copy(turn:ChatTurn){
    try {await navigator.clipboard.writeText(turn.text);setCopied(turn.id);}
    catch {setCopied("failed-"+turn.id);}
    window.setTimeout(()=>setCopied(""),1800);
  }
  async function clear(){
    if((turns.length || question) && !await confirmAction("Start a new chat?","This clears the conversation and draft in this tab. Your orders stay unchanged.","New chat"))return;
    setQuestion("");setTurns([]);setBelow(false);input.current?.focus();
  }
  if(!facts && !failed) return <CopilotSkeleton/>;

  const prompts:{icon:keyof typeof icons;label:string;text:string}[]=[
    {icon:"report",label:tx("copilotGroupBoard"),text:"What is on the Pune board right now?"},
    {icon:"clock",label:tx("copilotLate"),text:"Which orders are late?"},
    {icon:"drivers",label:tx("copilotFree"),text:"How many free drivers are in "+(zone?.name??"Pune")+"?"},
    ...(waiting?[{icon:"box" as const,label:"Compare drivers · "+waiting.code,text:"Recommend drivers for "+waiting.code}]:[]),
  ];
  const composer=<form className="chat-compose" onSubmit={submit}>
    <textarea ref={input} rows={1} aria-label="Ask Copilot" data-testid="copilot-question" placeholder={hi?tx("copilotPlaceholder"):"Ask about orders, drivers or deadlines"}
      value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={onKey}/>
    <div className="chat-tools">
      <ThemedSelect compact icon={<Icon name="pin"/>} testId="copilot-zone"
        label={hi?"सुझावों का क्षेत्र":"Zone for suggestions"} value={zone?.id??""} onChange={setZoneId}
        options={(facts?.zones??[]).map(z=>({value:z.id,label:z.name}))}/>
      {zone && <button className="chat-risk" type="button" disabled={busy} onClick={()=>void ask("Which drivers in "+zone.name+" will miss a deadline?")}><Icon name="clock"/>{tx("copilotGroupDeadline")}</button>}
      {busy?<button type="button" className="chat-send" aria-label="Stop response" onClick={()=>active.current?.abort()}><span/></button>:
        <button type="submit" className="chat-send" aria-label={tx("copilotSend")} data-testid="copilot-ask" disabled={!question.trim()}><Icon name="send"/></button>}
    </div>
  </form>;
  return <section className="fleet-chat" data-testid="dispatcher-copilot" aria-label={tx("copilot")}>
    <div className="chat-top">
      <details ref={panel} onKeyDown={e=>{if(e.key==="Escape")e.currentTarget.open=false;}}>
        <summary><strong>{tx("copilot")}</strong><Icon name="down"/><span className={failed?"offline":""}>{failed?"Offline":"Pune"}</span></summary>
        <div className="chat-facts">
          <strong>{tx("copilotContext")}</strong>
          {facts && <small>Updated {new Date(facts.generatedAt).toLocaleTimeString("en-IN")}</small>}
          {failed && <p>{tx("copilotFactsFailed")}</p>}
          {facts && <>
            <p>{tx("copilotOpen")} <b>{open.length}</b></p>
            <p>{tx("copilotFree")} <b>{facts.drivers.filter(d=>!d.busy&&!d.stale).length}</b></p>
            <p>{tx("copilotStale")} <b>{facts.drivers.filter(d=>d.stale).length}</b></p>
            <p>{tx("copilotLate")} <b>{open.filter(o=>o.late).length}</b></p>
            {open.filter(o=>o.late).slice(0,4).map(o=><button key={o.id} onClick={()=>onOrder(o.id)}>{o.code} · {o.title} ↗</button>)}
          </>}
        </div>
      </details>
      <button data-testid="copilot-new" disabled={busy} onClick={()=>void clear()}><Icon name="new"/>{tx("copilotNew")}</button>
    </div>
    {failed && <div role="alert" className="chat-warning">{tx("copilotFactsFailed")} Refreshing automatically.</div>}
    {empty?<div className="chat-start">
      <h2>{hi?tx("copilotHello"):"What needs attention?"}</h2>
      {composer}
      <div className="chat-chips">{prompts.map(p=><button key={p.icon} title={p.text} onClick={()=>void ask(p.text)}><Icon name={p.icon}/>{p.label}</button>)}</div>
    </div>:<>
      <div className="chat-scroll" ref={thread} onScroll={e=>{
        const el=e.currentTarget;
        follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<70;
        setBelow(!follow.current);
      }}>
        <div className="chat-column" role="log" aria-live="polite">
          {turns.map((turn,index)=>{
            if(turn.role==="user") return <div className="chat-question" key={turn.id}>
              <button title="Edit question" aria-label="Edit question" disabled={busy} onClick={()=>{setQuestion(turn.text);input.current?.focus();}}><Icon name="edit"/></button>
              <p>{turn.text}</p>
            </div>;
            const ranking=turn.ranking;
            return <div key={turn.id} className="chat-answer" data-testid={turn===latest?"copilot-answer":undefined}>
              {ranking?.candidates.length?<div className="driver-ranking">
                <strong>Driver options for {ranking.code}</strong>
                <ol>{ranking.candidates.map((candidate,i)=><li key={candidate.driverId}>
                  <div className="candidate-line">
                    <button disabled={busy} onClick={()=>void ask("Where is "+candidate.driverId+"?")}>{i+1}. {candidate.driverId} ↗</button>
                    <span>{candidate.distanceKm.toFixed(2)} km to pickup</span>
                  </div>
                  <p>{candidate.reasons.map(reason=>reason.replace(ranking.orderId,ranking.code)).join(" · ")}</p>
                </li>)}</ol>
                <button className="chat-order" onClick={()=>onOrder(ranking.orderId)}>Review assignment in Orders →</button>
              </div>:<AnswerBody text={turn.text}/>}
              {turn.result?.offers && <button className="chat-order" data-testid="copilot-send-offers" disabled={busy||turn.sent} onClick={()=>void sendOffers(turn)}>
                {turn.sent?"Offers processed":turn.result.offers.length===1?"Review and send offer →":"Review and send "+turn.result.offers.length+" offers →"}</button>}
              {turn.result && !ranking && turn.result.citedIds.length>0 && <details className="chat-cites">
                <summary>{tx("copilotCited")} · {turn.result.citedIds.length}</summary>
                {turn.result.citedIds.map(id=>{
                  const order=facts?.orders.find(o=>o.id===id);
                  if(order)return <button key={id} onClick={()=>onOrder(id)}>{order.code} ↗</button>;
                  if(id.startsWith("drv-"))return <button disabled={busy} key={id} onClick={()=>void ask("Where is "+id+"?")}>{id} ↗</button>;
                  return <span key={id}>{id}</span>;
                })}
              </details>}
              <div className="chat-actions">
                <button title={tx("copilotCopy")} aria-label={tx("copilotCopy")} onClick={()=>void copy(turn)}><Icon name={copied===turn.id?"check":"copy"}/></button>
                <button title={tx("copilotRetry")} aria-label={tx("copilotRetry")} disabled={busy} onClick={()=>void ask(turn.question??turns[index-1]?.text??"")}><Icon name="retry"/></button>
                <small>{ranking?"Dispatch ranking":turn.result?.source==="model"?tx("copilotSourceModel"):turn.result?tx("copilotSourceRules"):""}
                  {" · "}{new Date(Number(turn.id.slice(2))).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit"})}</small>
                {copied==="failed-"+turn.id && <small role="alert">Copy unavailable</small>}
              </div>
            </div>;
          })}
        </div>
        {busy && <div className="chat-column chat-pending" data-testid="copilot-pending">
          {partial?<p>{partial}<i/></p>:<><RequestStatus label={pending}/><div aria-hidden className="chat-lines"><div className="bone"/><div className="bone"/></div></>}
        </div>}
      </div>
      <div className="chat-dock">
        {below && <button className="chat-bottom" aria-label="Jump to latest" onClick={()=>{follow.current=true;setBelow(false);if(thread.current)thread.current.scrollTop=thread.current.scrollHeight;}}><Icon name="down"/></button>}
        {composer}
        <small>{hi?tx("copilotLead"):"Answers use a snapshot of dispatch data. Check the order before assigning."}</small>
      </div>
    </>}
  </section>;
}
