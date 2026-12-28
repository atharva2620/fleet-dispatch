"use client";

import type {Report} from "./DispatcherVoiceNotes";
import "./reports.css";
import { confirmAction } from "@/lib/confirmAction";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

function encodeWav(samples: Float32Array, sampleRate: number) {
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (const sample of samples) {
    const clipped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([bytes], { type: "audio/wav" });
}

async function blobToWav(blob: Blob) {
  const context = new AudioContext();
  try{
  const decoded = await context.decodeAudioData((await blob.arrayBuffer()).slice(0));
  const channel = decoded.getChannelData(0);
  if(decoded.duration>60.5)throw Error("Choose audio under 60 seconds.");
  const targetRate = 16000;
  const ratio = decoded.sampleRate / targetRate;
  const length = Math.max(1, Math.round(channel.length / ratio));
  const sampled = new Float32Array(length);
  for (let i = 0; i < length; i += 1) sampled[i] = channel[Math.min(channel.length - 1, Math.round(i * ratio))] ?? 0;
  return encodeWav(sampled, targetRate);
  }finally{await context.close();}
}

async function blobToBase64(blob: Blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function newId(){return crypto.randomUUID?.()??Date.now()+"-"+Math.random().toString(36).slice(2);}

export function DriverVoiceNote({driverId}:{driverId:string}){
  const recorder=useRef<MediaRecorder|null>(null);
  const mounted=useRef(false);
  const [seconds,tick]=useState(0),[phase,set]=useState<"idle"|"starting"|"recording"|"encoding"|"sending">("idle");
  const [audio,attach]=useState(""),[share,consent]=useState(false),[text,type]=useState("");
  const [typed,mode]=useState(false),[status,say]=useState(""),[last,receipt]=useState<Report>();
  const audioKey=useRef(""),typedKey=useRef("");
  const busy=phase!=="idle";
  const recording=phase==="recording";
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;recorder.current?.stream.getTracks().forEach(track=>track.stop());};
  },[]);
  useEffect(()=>{
    if(!recording)return;
    const timer=setInterval(()=>tick(s=>s+1),1000);
    const limit=setTimeout(()=>{if(recorder.current?.state==="recording")recorder.current.stop();},60000);
    return ()=>{clearInterval(timer);clearTimeout(limit);};
  },[recording]);
  async function prepare(blob:Blob){
    set("encoding");say("Preparing preview…");
    try{
      if(blob.size>12000000)throw Error();
      const wav=await blobToWav(blob);
      attach(await blobToBase64(wav));audioKey.current=newId();say("");
    }catch{say("Use a short, clear recording under 60 seconds or type your report.");}
    finally{set("idle");}
  }
  async function start(){
    say("");tick(0);set("starting");
    let stream:MediaStream|undefined;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!mounted.current){stream.getTracks().forEach(t=>t.stop());return;}
      const r=new MediaRecorder(stream);
      const chunks:Blob[]=[];
      recorder.current=r;
      r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      r.onstop=()=>{
        r.stream.getTracks().forEach(t=>t.stop());
        if(mounted.current)void prepare(new Blob(chunks,{type:r.mimeType}));
      };
      r.start();set("recording");
    }catch{
      stream?.getTracks().forEach(t=>t.stop());set("idle");
      say("Microphone unavailable. Use HTTPS or localhost and allow microphone access, upload a recording, or type instead.");
    }
  }
  async function send(){
    if(busy||!(typed?text.trim():audio))return;
    if(!await confirmAction("Send report to dispatch?",(typed?text.trim():share?"Dispatch can replay this recording.":"Only the transcript and report details will be saved.")+" Reported delays can change active delivery ETAs.","Send report"))return;
    set("sending");say(typed?"Sending report…":"Transcribing and checking active orders…");
    try{
      const response=await fetch("/api/backend/driver/voice-notes",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({expectedDriverId:driverId,requestId:typed?typedKey.current:audioKey.current,typedBackup:typed,...(typed?{transcript:text}:{audioBase64:audio,mimeType:"audio/wav",shareAudio:share})})});
      if(response.status===401)window.dispatchEvent(new Event("fleet:unauthorized"));
      const data=await response.json();
      if(!response.ok){say(response.status===400&& !typed?"Recording could not be processed. Check the audio or type your report.":data.error||"Could not send. Retry.");return;}
      receipt(data.note);say("Report sent to dispatch.");
      if(typed)type("");else{attach("");consent(false);}
    }catch{say("Delivery unconfirmed. Retry this draft when connected.");}
    finally{set("idle");}
  }
  return <div className="reports report-driver" data-testid="driver-voice">
    <div className="report-top"><h1>Voice notes</h1><small>{driverId}</small></div>
    <section className="report-detail">
      <h2>Report a road issue</h2>
      <p>Include what happened, the location and any extra minutes. For example, “Traffic in Shivajinagar, 12 minutes late.”</p>
      <div className="report-tabs">{["Record audio","Type instead"].map((label,i)=><button key={label} disabled={busy} aria-pressed={typed===Boolean(i)} onClick={()=>{mode(Boolean(i));say("");}}>{label}</button>)}</div>
      {typed?<textarea aria-label="Typed report" data-testid="voice-backup" placeholder="What happened?" value={text} disabled={busy} rows={4} maxLength={1200}
        onChange={e=>{type(e.target.value);typedKey.current=newId();}}/>:
        <div className="recorder">
          {audio?<><audio controls src={"data:audio/wav;base64,"+audio}/>
            <button className="report-link" disabled={busy} onClick={()=>{attach("");consent(false);say("");}}>Discard recording</button>
            <label><input type="checkbox" disabled={busy} checked={share} onChange={e=>consent(e.target.checked)}/> Save audio for dispatcher playback</label></>:<>
          {recording?<><strong role="timer">● Recording · {seconds}s / 60s</strong>
            <Button data-testid="voice-stop" onClick={()=>{if(recorder.current?.state==="recording")recorder.current.stop();}}>Stop and review</Button></>:<>
            <Button data-testid="voice-record" disabled={busy} onClick={start}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0014 0v-2M12 19v4"/></svg>
              {phase==="starting"?"Opening microphone…":"Record voice note"}</Button>
            <label className="report-upload">Upload audio · up to 60s<input type="file" accept="audio/*" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void prepare(file);e.target.value="";}}/></label>
          </>}</>}
        </div>}
      {(typed||audio)&&<Button data-testid={typed?"voice-backup-send":"voice-send"} disabled={busy||(typed&&!text.trim())} onClick={send}>{phase==="sending"?"Sending…":"Send report"}</Button>}
      <div role="status" data-testid="voice-status">{status}</div>
    </section>
    {last&&<section className="report-detail" data-testid="voice-last"><h3>Last report · {last.type}</h3><blockquote>{last.transcript}</blockquote>
      <p>{last.location==="unknown"?"Place not identified":last.location} · {last.delayMinutes?"+"+last.delayMinutes+" min":"No delay applied"}</p>
      {last.impact.length?last.impact.map(o=><strong key={o.id}>{o.code} · ETA {o.before} → {o.after} min</strong>):<small>No order ETA changed.</small>}</section>}
  </div>;
}
