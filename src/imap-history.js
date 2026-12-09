// Partial mailbox history scanner. Read-only IMAP; local stops go to the existing
// suppression outbox and ordinary replies are held for review, never auto-answered.
// It does NOT certify complete mailbox coverage or grant coordinator freshness.
import {ImapSession} from './imap.js';
import {classifyInbound,decodeBody,DSN_FROM,DSN_SUBJECT} from './inbound.js';
import {nowIso} from './lib.js';
const enc=new TextEncoder();
const emailRe=/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
function headers(raw){
 const out={};for(const line of raw.replace(/\r?\n[ \t]+/g,' ').split(/\r?\n/)){
  const i=line.indexOf(':');if(i>0){const k=line.slice(0,i).trim().toLowerCase();out[k]=out[k]?out[k]+', '+line.slice(i+1).trim():line.slice(i+1).trim()}
 }return out;
}
const addr=v=>(String(v||'').match(emailRe)||[])[0]?.toLowerCase()||'';
export async function historyKey(user,folder){
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(`${user.toLowerCase()}\0${folder}`)));
 return 'imap-history-v1:'+Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
}
async function known(db,email){
 const row=await db.prepare("SELECT 1 x FROM leads WHERE lower(email)=? UNION SELECT 1 x FROM outbox WHERE lower(to_email)=? AND status='sent' LIMIT 1").bind(email,email).first();
 return !!row;
}
async function suppress(db,email,why){
 const r=await db.prepare('INSERT OR IGNORE INTO suppress(target,reason,at) VALUES (?,?,?)').bind(email,why,nowIso()).run();
 if(r.success===false)throw Error('suppression persistence failed');
}
async function hold(db,email,kind){
 const r=await db.prepare(`INSERT INTO history_reply_holds(email,kind,observed_at) VALUES (?,?,?)
 ON CONFLICT(email) DO UPDATE SET kind=CASE WHEN history_reply_holds.kind='historical_reply' THEN history_reply_holds.kind ELSE excluded.kind END,observed_at=excluded.observed_at`)
 .bind(email,kind,nowIso()).run();
 if(r.success===false)throw Error('reply hold persistence failed');
}
export async function hasHistoryHold(db,email,kind){
 const r=await db.prepare("SELECT kind FROM history_reply_holds WHERE email=?").bind(String(email).toLowerCase()).first();
 return !!r && (r.kind==='historical_reply' || kind!=='link');
}
async function processMessage(db,msg,ours,historical){
 const h=headers(msg.header),from=addr(h.from),text=decodeBody(msg.text);
 if(!from || ours.includes(from))return;
 const kind=classifyInbound({from,subject:h.subject||'',text,headers:h}).kind;
 if(['bounce','soft','gone'].includes(kind)){
  const isDsn=DSN_FROM.test(from) || DSN_SUBJECT.test(h.subject||'') || !!h['x-failed-recipients'] || /^(?:final-recipient|diagnostic-code):/im.test(text);
  if(!isDsn){if(await known(db,from))await suppress(db,from,kind==='bounce'?'bounced':'undeliverable');return;}
  // Avoid matching arbitrary quoted addresses in a multipart/forwarded report.
  // Unknown report formats are intentionally left for further backfill work.
  const fields=[h['x-failed-recipients']||'',...(text.match(/^(?:final-recipient|original-recipient|x-failed-recipients):[^\r\n]*/gim)||[]),...(text.match(/delivery to\s+[^\s<>]+@[^\s<>]+/gim)||[])];
  const possible=new Set(fields.flatMap(field=>[...field.matchAll(emailRe)].map(x=>x[0].toLowerCase())));
  for(const candidate of possible)if(!ours.includes(candidate)&&await known(db,candidate))await suppress(db,candidate,kind==='bounce'?'bounced':'undeliverable');
  return;
 }
 if(kind==='auto')return;
 if(!await known(db,from))return;
 if(kind==='stop')await suppress(db,from,'reply-stop');
 else await hold(db,from,historical?'historical_reply':'new_reply');
}
/** One oldest-first page for one mailbox/folder; safe to call concurrently. */
export async function scanHistoryFolder(env,box,folder,{open=o=>ImapSession.open(o),max=5,ownAddresses=[]}={}){
 if(!box?.user || !box?.pass)throw Error('mailbox unavailable');
 if(!Number.isInteger(max)||max<1||max>10)throw Error('invalid page size');
 const key=await historyKey(box.user,folder),old=await env.DB.prepare('SELECT v FROM settings WHERE k=?').bind(key).first(),previous=old?.v??null;
 let mark=null;if(previous!==null){try{mark=JSON.parse(previous)}catch{throw Error('invalid history cursor')}
  if(!Number.isSafeInteger(mark?.v)||mark.v<1||!Number.isSafeInteger(mark.u)||mark.u<0||!Number.isSafeInteger(mark.historyThrough)||mark.historyThrough<0)throw Error('invalid history cursor');}
 const imap=await open({host:env.IMAP_HOST||'imap.gmail.com',user:box.user,pass:box.pass});
 try{
  const meta=await imap.examine(folder);
  if(!Number.isSafeInteger(meta?.uidValidity)||meta.uidValidity<1||!Number.isSafeInteger(meta.uidNext)||meta.uidNext<1)throw Error('missing IMAP UID metadata');
  const same=mark?.v===meta.uidValidity;if(same&&mark.u>=meta.uidNext)throw Error('inconsistent history cursor');
  const from=same?mark.u+1:1,historyThrough=same?mark.historyThrough:meta.uidNext-1;
  const found=await imap.uidSearch(`UID ${from}:*`);
  if(!Array.isArray(found)||found.some(n=>!Number.isSafeInteger(n)||n<1)||new Set(found).size!==found.length)throw Error('invalid IMAP UID search');
  const ids=found.filter(n=>n>=from&&n<meta.uidNext).sort((a,b)=>a-b).slice(0,max),msgs=await imap.fetchHistory(ids);
  if(!Array.isArray(msgs)||msgs.length!==ids.length||new Set(msgs.map(m=>m.uid)).size!==ids.length||ids.some(n=>!msgs.some(m=>m.uid===n))||msgs.some(m=>typeof m.header!=='string'||!m.header.trim()||typeof m.text!=='string'))throw Error('incomplete IMAP history fetch');
  const ours=[...ownAddresses,box.user].map(x=>String(x||'').trim().toLowerCase()).filter(Boolean);
  for(const msg of msgs.sort((a,b)=>a.uid-b.uid))await processMessage(env.DB,msg,ours,msg.uid<=historyThrough);
  const end=await imap.examine(folder);if(end?.uidValidity!==meta.uidValidity)throw Error('IMAP UIDVALIDITY changed');
  const value=JSON.stringify({v:meta.uidValidity,u:ids.length?ids.at(-1):meta.uidNext-1,historyThrough});
  const result=previous===null?await env.DB.prepare('INSERT OR IGNORE INTO settings(k,v) VALUES (?,?)').bind(key,value).run()
   :await env.DB.prepare('UPDATE settings SET v=? WHERE k=? AND v=?').bind(value,key,previous).run();
  if(result.success===false || Number(result.meta?.changes||0)!==1)throw Error('history cursor changed concurrently');
  return {checked:ids.length,partial:true};
 }finally{await imap.logout()}
}
