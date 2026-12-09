import test from 'node:test';
import assert from 'node:assert/strict';
import {env as mkEnv,fakeSmtp,TUESDAY} from './helpers.mjs';
import {scanHistoryFolder,historyKey,hasHistoryHold} from '../src/imap-history.js';
import {ImapSession} from '../src/imap.js';
import {sendNext,config} from '../src/engine.js';
import {getSettings,setSetting} from '../src/lib.js';
const box={user:'owner@example.test',pass:'not-a-real-password'},enc=new TextEncoder();
const msg=(uid,from,subject,text,extra='')=>({uid,header:`From: ${from}\r\nSubject: ${subject}\r\n${extra}`,text});
async function lead(e,email='person@customer.test',status='ready'){
 await e.DB.prepare("INSERT INTO leads(source,source_id,url,domain,status,email,findings,posted_at,first_at,created_at) VALUES ('test',?,'https://customer.test',?, ?,?,'[]',?,?,?)")
  .bind(email,email.split('@')[1],status,email,new Date(TUESDAY).toISOString(),new Date(TUESDAY-86400000).toISOString(),new Date(TUESDAY).toISOString()).run();
}
const openMailbox=({messages=[],validity=5,next=6,onExamine,omit=false,searchOverride}={})=>async()=>({
 async examine(folder){return onExamine?onExamine(folder):{uidValidity:validity,uidNext:next}},
 async uidSearch(q){if(searchOverride)return searchOverride(q);const start=Number(q.match(/UID (\d+)/)[1]);return messages.map(x=>x.uid).filter(n=>n>=start)},
 async fetchHistory(ids){return messages.filter(x=>ids.includes(x.uid)).slice(omit?1:0)},async logout(){}
});
async function cursor(e,folder='INBOX',user=box.user){const key=await historyKey(user,folder);return (await e.DB.prepare('SELECT v FROM settings WHERE k=?').bind(key).first())?.v;}

test('historical stop is durably backfilled to suppression sync without touching queued lead',async()=>{
 const e=mkEnv();await lead(e);const before=await e.DB.prepare('SELECT status FROM leads').first();
 const open=openMailbox({messages:[msg(1,'person@customer.test','Re: audit','Please stop emailing me')]});
 const r=await scanHistoryFolder(e,box,'INBOX',{open});assert.deepEqual(r,{checked:1,partial:true});
 assert.equal((await e.DB.prepare('SELECT reason FROM suppress').first()).reason,'reply-stop');
 assert.equal((await e.DB.prepare('SELECT reason FROM coordination_suppression_outbox').first()).reason,'reply-stop');
 assert.deepEqual(await e.DB.prepare('SELECT status FROM leads').first(),before);
 assert.equal((await e.DB.prepare('SELECT COUNT(*) n FROM outbox').first()).n,0);
 assert.deepEqual(JSON.parse(await cursor(e)),{v:5,u:1,historyThrough:5});
});
test('historical positive reply creates hold, never a stale automated reply or queue mutation',async()=>{
 const e=mkEnv();await lead(e);const open=openMailbox({messages:[msg(1,'person@customer.test','Re: audit','Sounds useful, please share')]});
 await scanHistoryFolder(e,box,'INBOX',{open});
 assert.equal((await e.DB.prepare('SELECT kind FROM history_reply_holds').first()).kind,'historical_reply');
 assert.equal(await hasHistoryHold(e.DB,'person@customer.test','first'),true);assert.equal(await hasHistoryHold(e.DB,'person@customer.test','link'),true);
 assert.equal((await e.DB.prepare('SELECT status FROM leads').first()).status,'ready');assert.equal((await e.DB.prepare('SELECT COUNT(*) n FROM outbox').first()).n,0);
});
test('new reply holds sequence, but allows the normal in-thread reply link path',async()=>{
 const e=mkEnv();await lead(e);const key=await historyKey(box.user,'INBOX');
 await e.DB.prepare('INSERT INTO settings(k,v) VALUES (?,?)').bind(key,JSON.stringify({v:5,u:5,historyThrough:5})).run();
 const open=openMailbox({next:7,messages:[msg(6,'person@customer.test','Re: audit','Can you send the link?')]});
 await scanHistoryFolder(e,box,'INBOX',{open});
 assert.equal(await hasHistoryHold(e.DB,'person@customer.test','follow'),true);assert.equal(await hasHistoryHold(e.DB,'person@customer.test','link'),false);
});
test('delivery report suppresses known failed recipient, not quoted addresses or mailbox owner',async()=>{
 const e=mkEnv();await lead(e);await lead(e,'another@other.test');
 const body='Final-Recipient: rfc822; person@customer.test\r\nDiagnostic-Code: smtp; 550 5.1.1 user unknown\r\nQuoted: another@other.test owner@example.test';
 await scanHistoryFolder(e,box,'INBOX',{open:openMailbox({messages:[msg(1,'mailer-daemon@gmail.test','Delivery Status Notification',body)]})});
 assert.deepEqual((await e.DB.prepare('SELECT target FROM suppress ORDER BY target').all()).results.map(x=>x.target),['person@customer.test']);
});
test('oldest-first pages resume and never checkpoint an incomplete fetch or malformed search',async()=>{
 const e=mkEnv();const messages=Array.from({length:5},(_,i)=>msg(i+1,'unknown@example.test','hello','hello'));
 await scanHistoryFolder(e,box,'INBOX',{open:openMailbox({messages}),max:2});assert.equal(JSON.parse(await cursor(e)).u,2);
 await assert.rejects(()=>scanHistoryFolder(e,box,'INBOX',{open:openMailbox({messages,omit:true}),max:2}),/incomplete/);assert.equal(JSON.parse(await cursor(e)).u,2);
 await assert.rejects(()=>scanHistoryFolder(e,box,'INBOX',{open:openMailbox({messages,searchOverride:()=>[3,NaN]}),max:2}),/invalid/);assert.equal(JSON.parse(await cursor(e)).u,2);
 await scanHistoryFolder(e,box,'INBOX',{open:openMailbox({messages}),max:2});assert.equal(JSON.parse(await cursor(e)).u,4);
});
test('folder or mailbox identity change and UIDVALIDITY reset restart at UID 1',async()=>{
 const e=mkEnv();let searches=[];
 function open(v){return async()=>({async examine(){return {uidValidity:v,uidNext:3}},async uidSearch(q){searches.push(q);return [1,2]},async fetchHistory(ids){return ids.map(n=>msg(n,'nobody@example.test','hello','hi'))},async logout(){}})}
 await scanHistoryFolder(e,box,'INBOX',{open:open(5)});await scanHistoryFolder(e,box,'INBOX',{open:open(6)});
 await scanHistoryFolder(e,box,'[Gmail]/Spam',{open:open(6)});await scanHistoryFolder(e,{...box,user:'other@example.test'},'INBOX',{open:open(6)});
 assert.deepEqual(searches,['UID 1:*','UID 1:*','UID 1:*','UID 1:*']);
});
test('UIDVALIDITY change during processing cannot advance cursor',async()=>{
 const e=mkEnv();let calls=0;const open=openMailbox({messages:[msg(1,'unknown@example.test','hi','hello')],onExamine:()=>({uidValidity:++calls===1?5:6,uidNext:6})});
 await assert.rejects(()=>scanHistoryFolder(e,box,'INBOX',{open}),/UIDVALIDITY changed/);assert.equal(await cursor(e),undefined);
});
test('overlapping scan cannot overwrite newer cursor or mailbox pause',async()=>{
 const e=mkEnv(),key=await historyKey(box.user,'INBOX');await e.DB.prepare('INSERT INTO settings(k,v) VALUES (?,?)').bind(key,JSON.stringify({v:5,u:1,historyThrough:5})).run();let calls=0;
 const open=openMailbox({messages:[msg(2,'unknown@example.test','hello','hello')],onExamine:async()=>{if(++calls===2){await e.DB.prepare('UPDATE settings SET v=? WHERE k=?').bind(JSON.stringify({v:5,u:4,historyThrough:5}),key).run();await setSetting(e,'mail_paused','paused')}return {uidValidity:5,uidNext:6}}});
 await assert.rejects(()=>scanHistoryFolder(e,box,'INBOX',{open}),/changed concurrently/);
 assert.equal(JSON.parse(await cursor(e)).u,4);assert.equal((await getSettings(e)).mail_paused,'paused');
});
test('missing hold table blocks sending without modifying the lead',async()=>{
 const e=mkEnv();await lead(e);await setSetting(e,'postal_address','PO box');await setSetting(e,'gmail_user','owner@example.test');await setSetting(e,'gmail_pass','password');
 e.DB.raw.exec('DROP TABLE history_reply_holds');const smtp=fakeSmtp(),before=await e.DB.prepare('SELECT status FROM leads').first();
 const r=await sendNext(e,config(e,await getSettings(e)),{now:TUESDAY,smtpOpen:smtp});assert.equal(r.why,'history hold state unavailable');assert.deepEqual(await e.DB.prepare('SELECT status FROM leads').first(),before);assert.equal(smtp.sent.length,0);
});
test('unrecognized or malformed IMAP SEARCH cannot look like an empty inbox',async()=>{
 const s=ImapSession.over({});for(const lines of [[],['* SEARCH 1 junk'],['* SEARCH 2 2'],['* SEARCH 0']]){
  s.cmd=async()=>({status:'OK',untagged:lines.map(line=>({line,literals:[]})),text:''});await assert.rejects(()=>s.uidSearch('UID 1:*'));
 }
 s.cmd=async()=>({status:'OK',untagged:[{line:'* SEARCH',literals:[]}],text:''});assert.deepEqual(await s.uidSearch('UID 1:*'),[]);
});
test('history FETCH requires both header and body, including actual literals',async()=>{
 const s=ImapSession.over({});s.cmd=async()=>({status:'OK',untagged:[{line:'* 1 FETCH (UID 9 BODY[HEADER.FIELDS (FROM SUBJECT)] \u00000\u0000 BODY[TEXT]<0> \u00001\u0000)',literals:[enc.encode('From: a@example.test\r\nSubject: hi\r\n'),enc.encode('stop')]}]});
 const out=await s.fetchHistory([9]);assert.equal(out[0].uid,9);assert.match(out[0].header,/From:/);assert.equal(out[0].text,'stop');
});
test('stop persists before a failed cursor checkpoint and safely replays',async()=>{
 const e=mkEnv();await lead(e);const key=await historyKey(box.user,'INBOX');await e.DB.prepare('INSERT INTO settings(k,v) VALUES (?,?)').bind(key,JSON.stringify({v:5,u:0,historyThrough:5})).run();
 let calls=0;const messages=[msg(1,'person@customer.test','Re','Stop')];
 const conflicting=openMailbox({messages,onExamine:async()=>{if(++calls===2)await e.DB.prepare('UPDATE settings SET v=? WHERE k=?').bind(JSON.stringify({v:5,u:0,historyThrough:4}),key).run();return {uidValidity:5,uidNext:6}}});
 await assert.rejects(()=>scanHistoryFolder(e,box,'INBOX',{open:conflicting}),/changed concurrently/);
 assert.equal((await e.DB.prepare('SELECT COUNT(*) n FROM suppress').first()).n,1);
 await scanHistoryFolder(e,box,'INBOX',{open:openMailbox({messages})});
 assert.equal((await e.DB.prepare('SELECT COUNT(*) n FROM suppress').first()).n,1);assert.equal(JSON.parse(await cursor(e)).u,1);
});
test('a reply hold arriving during coordinator consume preserves the lead and prevents SMTP',async()=>{
 const e=mkEnv();await lead(e);await e.DB.prepare('UPDATE leads SET findings=?').bind(JSON.stringify([{short:'s',detail:'d'}])).run();await setSetting(e,'postal_address','PO Box');await setSetting(e,'gmail_user','owner@example.test');await setSetting(e,'gmail_pass','password');
 e.MAIL_COORDINATOR_TEST=async op=>{if(op==='consume')await e.DB.prepare('INSERT INTO history_reply_holds(email,kind,observed_at) VALUES (?,?,?)').bind('person@customer.test','historical_reply',new Date(TUESDAY).toISOString()).run();return true};
 const smtp=fakeSmtp(),r=await sendNext(e,config(e,await getSettings(e)),{now:TUESDAY,smtpOpen:smtp});
 assert.equal(r.sent,false);assert.equal(r.why,'local safety state changed');assert.equal(smtp.sent.length,0);assert.equal((await e.DB.prepare('SELECT status FROM leads').first()).status,'ready');
});
test('historical-scan option works while mail is paused and does not certify freshness or send',async()=>{
 const {tick}=await import('../src/engine.js');const e=mkEnv({IMAP_HISTORY_ENABLED:'true'});await lead(e);await setSetting(e,'postal_address','PO Box');await setSetting(e,'gmail_user',box.user);await setSetting(e,'gmail_pass',box.pass);await setSetting(e,'mail_paused','pause');await setSetting(e,'hunt_day',new Date(TUESDAY).toISOString().slice(0,10));await setSetting(e,'tidy_day',new Date(TUESDAY).toISOString().slice(0,10));
 const smtp=fakeSmtp(),open=openMailbox({messages:[msg(1,'person@customer.test','Re','Stop')]});
 const out=await tick(e,{now:TUESDAY,force:true,imapOpen:open,smtpOpen:smtp,fetcher:async()=>new Response('',{status:404})});
 assert.equal(out.history.partial,true);assert.equal(out.send.sent,false);assert.equal(smtp.sent.length,0);assert.ok(!(await getSettings(e)).imap_ok_at);
});
test('a held recipient does not starve unrelated safe leads',async()=>{
 const {nextMessage}=await import('../src/engine.js');const e=mkEnv();await lead(e,'hold@customer.test');await lead(e,'safe@other.test');
 await e.DB.prepare('UPDATE leads SET priority=10 WHERE email=?').bind('hold@customer.test').run();
 await e.DB.prepare('INSERT INTO history_reply_holds(email,kind,observed_at) VALUES (?,?,?)').bind('hold@customer.test','historical_reply',new Date(TUESDAY).toISOString()).run();
 const c={boxes:[box],followDays:7,freshDays:10};const next=await nextMessage(e,c,TUESDAY,0);assert.equal(next.lead.email,'safe@other.test');
 assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE email='hold@customer.test'").first()).status,'ready');
});
