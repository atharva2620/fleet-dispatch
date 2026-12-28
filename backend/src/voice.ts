import { randomUUID } from "node:crypto";
import type pg from "pg";
import { appendEvent } from "./events.js";
import { transcribeWav } from "./transcribe.js";

export type VoiceNote = {
  id: string;
  driverId: string;
  audioBytes: number;
  mimeType: string;
  transcript: string;
  type: string;
  location: string;
  delayMinutes: number;
  source: "audio" | "typed-backup";
  affectedOrderIds: string[];
  createdAt: string;
  driverName:string;
  impact:{id:string;code:string;before:number;after:number}[];
  reviewedAt:string|null;
  reviewedBy:string|null;
  playable:boolean;
};

const ZONE_NAMES = [
  ["koregaon park","Koregaon Park"], ["sancheti","Shivajinagar"], ["hinjawadi","Hinjewadi"],
  ["viman nagar","Viman Nagar"], ["magarpatta","Magarpatta"], ["deccan","Deccan"], ["pune station","Pune Station"],
  ["fc road","FC Road"], ["jm road","JM Road"], ["wakad","Wakad"], ["aundh","Aundh"],
  ["kothrud", "Kothrud"],
  ["shivajinagar", "Shivajinagar"],
  ["shivaji", "Shivajinagar"],
  ["baner", "Baner"],
  ["baneh", "Baner"],
  ["bane", "Baner"],
  ["banner", "Baner"],
  ["hinjewadi", "Hinjewadi"],
  ["kharadi", "Kharadi"],
  ["hadapsar", "Hadapsar"],
] as const;

export function structureTranscript(transcript: string) {
  const text = transcript.trim();
  if (!text) throw new Error("Transcript is required.");
  if(text.length>1200||/blank[_ -]?audio|^\[(silence|music|noise)\]$/i.test(text))throw Error("No usable report. Record again or type the details.");
  const lower=text.toLowerCase().replace(/[-–]/g," ");
  const location=ZONE_NAMES.find(([key])=>new RegExp("\\b"+key+"\\b").test(lower))?.[1]??"unknown";
  const incident=/\b(break ?down|accident|puncture|incident|collision|flat tire|flat tyre|road (?:is )?(?:closed|blocked)|engine trouble)\b/.test(lower);
  const negated=/\b(no (?:more |further |additional )?(?:delay|traffic)|not (?:delayed|late)|on time|delay (?:cleared|resolved))\b/.test(lower);
  const delay=!negated&&/\b(delay(?:ed|s)?|late|stuck|traffic|jam|dili|trasik|adding|extra|held up|blocked|behind schedule|heavy rain)\b/.test(lower);
  const type=incident?"incident":delay?"delay":/\b(pickup|picked|arrived|location|reached)\b/.test(lower)?"location":"note";
  const units="zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
  const tens:Record<string,number>={twenty:20,thirty:30,forty:40,fifty:50,sixty:60};
  const normalized=lower.replace(/\b(?:twenty|thirty|forty|fifty|sixty)(?: (?:one|two|three|four|five|six|seven|eight|nine))?\b/g,m=>{
    const [base,unit]=m.split(" ");
    return String(tens[base]+(unit?units.indexOf(unit):0));
  }).replace(/\b[a-z]+\b/g,m=>units.includes(m)?String(units.indexOf(m)):m);
  const duration=normalized.match(/\b(\d+)\s*(?:minutes?|mins?)\b(?!\s+(?:ago|earlier))/);
  const hours=normalized.match(/\b(\d+)\s*(?:hours?|hrs?)\b(?!\s+ago)/);
  const delayMinutes=!negated&&(delay||incident)?Number(duration?.[1]||0)+60*Number(hours?.[1]||0):0;
  if(delayMinutes>1440)throw Error("Check the delay duration and send again.");
  return { type, location, delayMinutes, transcript: text };
}

function present(row: Record<string, unknown>): VoiceNote {
  return {
    id: String(row.id),
    driverName:String(row.driver_name||row.driver_id),
    impact:row.impact as VoiceNote["impact"],
    reviewedAt:row.reviewed_at?new Date(String(row.reviewed_at)).toISOString():null,
    reviewedBy:row.reviewed_by?String(row.reviewed_by):null,
    playable:Boolean(row.playable),
    driverId: String(row.driver_id),
    audioBytes: Number(row.audio_bytes),
    mimeType: String(row.mime_type),
    transcript: String(row.transcript),
    type: String(row.note_type),
    location: String(row.location),
    delayMinutes: Number(row.delay_minutes),
    source: row.source === "typed-backup" ? "typed-backup" : "audio",
    affectedOrderIds: Array.isArray(row.affected_order_ids) ? row.affected_order_ids.map(String) : [],
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

const fields=`id,driver_id,audio_bytes,mime_type,transcript,note_type,location,delay_minutes,source,affected_order_ids,
  created_at,impact,reviewed_at,reviewed_by,recording IS NOT NULL AS playable,
  (SELECT name FROM drivers WHERE id=voice_notes.driver_id) AS driver_name`;

export async function listVoiceNotes(pool: pg.Pool, limit = 20) {
  const result=await pool.query(`SELECT ${fields} FROM voice_notes ORDER BY created_at DESC LIMIT $1`,[Math.min(Math.max(limit,1),100)]);
  return result.rows.map(present);
}

const filters={
  all:"TRUE",delay:"delay_minutes>0",incident:"note_type='incident'",blank:"transcript ILIKE '%blank_audio%'",
  changed:"jsonb_array_length(impact)>0",unread:"reviewed_at IS NULL",audio:"source='audio'",typed:"source='typed-backup'"
};
export function parseVoiceNoteFilter(raw:unknown){
  return typeof raw==="string"&&Object.hasOwn(filters,raw)?raw as keyof typeof filters:"all";
}
export async function listVoiceNotesPage(pool:pg.Pool,query:{page:number;pageSize:number;filter:keyof typeof filters;q:string}){
  const size=Math.min(50,Math.max(1,Math.floor(query.pageSize)));
  const where=`(${filters[query.filter]}) AND ($1='' OR concat_ws(' ',driver_id,transcript,location,note_type,impact::text,
    (SELECT name FROM drivers WHERE id=voice_notes.driver_id)) ILIKE '%'||$1||'%')`;
  const {rows:[stats]}=await pool.query(`SELECT count(*)::int AS all_count,count(*) FILTER(WHERE reviewed_at IS NULL)::int AS unread,
    count(*) FILTER(WHERE jsonb_array_length(impact)>0)::int AS changed,
    count(*) FILTER(WHERE ${where})::int AS total FROM voice_notes`,[query.q]);
  const totalPages=Math.max(1,Math.ceil(stats.total/size));
  const page=Math.min(totalPages,Math.max(1,Math.floor(query.page)));
  const result=await pool.query(`SELECT ${fields} FROM voice_notes WHERE ${where} ORDER BY created_at DESC,id LIMIT $2 OFFSET $3`,
    [query.q,size,(page-1)*size]);
  return {notes:result.rows.map(present),page,pageSize:size,totalPages,filter:query.filter,...stats};
}

export async function saveVoiceNote(pool:pg.Pool,input:{
  driverId:string;audioBase64?:string;mimeType?:string;transcript?:string;typedBackup?:boolean;requestId?:string;shareAudio?:boolean;
}){
  const source=input.typedBackup?"typed-backup":"audio";
  const audio=source==="audio"&&input.audioBase64?Buffer.from(input.audioBase64,"base64"):Buffer.alloc(0);
  const key=input.requestId||randomUUID();
  if(!/^[a-z0-9-]{1,100}$/i.test(key))throw Error("Invalid report identifier.");
  const id="vn-"+input.driverId+"-"+key;
  const result=(note:VoiceNote)=>({note,updatedOrderIds:note.impact.map(o=>o.id)});
  const prior=await pool.query(`SELECT ${fields} FROM voice_notes WHERE id=$1`,[id]);
  if(prior.rowCount)return result(present(prior.rows[0]));
  if(source==="audio"&&(audio.length<44||audio.length>2000000))throw Error("Record a voice note of up to 60 seconds.");
  // Bind to the accepted job before slow transcription. Never transfer a delay to the next job.
  const job=await pool.query(`SELECT id FROM assignments WHERE driver_id=$1 AND status='accepted'`,[input.driverId]);
  const structured=structureTranscript(source==="audio"?await transcribeWav(audio):String(input.transcript??""));
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const inserted=await client.query(`INSERT INTO voice_notes(id,driver_id,audio_bytes,mime_type,transcript,note_type,location,
      delay_minutes,source,affected_order_ids,recording) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{}',$10)
      ON CONFLICT(id) DO NOTHING RETURNING id`,[id,input.driverId,audio.length,source==="audio"?"audio/wav":"text/plain",
      structured.transcript,structured.type,structured.location,structured.delayMinutes,source,input.shareAudio&&source==="audio"?audio:null]);
    if(inserted.rowCount&&structured.delayMinutes){
      const area=structured.location!=="unknown"&&/\b(all drivers|entire zone|area wide|zone wide)\b/i.test(structured.transcript);
      const affected=await client.query(`UPDATE orders o SET eta_minutes=eta_minutes+$1,updated_at=clock_timestamp()
        WHERE (o.status IN ('assigned','picked_up') AND o.driver_id=$2 AND EXISTS
          (SELECT 1 FROM assignments a WHERE a.order_id=o.id AND a.id=ANY($3::text[]) AND a.status='accepted'))
        OR ($4 AND o.status IN ('assigned','picked_up') AND EXISTS(SELECT FROM assignments a WHERE a.order_id=o.id AND a.status='accepted') AND EXISTS(SELECT FROM zones z
          WHERE lower(z.name)=lower($5) AND ST_Covers(z.geom,o.pickup_geom)))
        RETURNING o.id,o.code,o.eta_minutes AS after,o.eta_minutes-$1 AS before`,
        [structured.delayMinutes,input.driverId,job.rows.map(r=>r.id),area,structured.location]);
      const ids=affected.rows.map(r=>r.id);
      await client.query("UPDATE voice_notes SET impact=$2,affected_order_ids=$3 WHERE id=$1",[id,JSON.stringify(affected.rows),ids]);
      for(const change of affected.rows)await appendEvent(client,"order.eta","order",change.id,{noteId:id,driverId:input.driverId,before:change.before,after:change.after});
    }
    const saved=await client.query(`SELECT ${fields} FROM voice_notes WHERE id=$1`,[id]);
    await client.query("COMMIT");
    return result(present(saved.rows[0]));
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}
