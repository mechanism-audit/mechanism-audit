import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {env as mkEnv, fakeSmtp, TUESDAY} from './helpers.mjs';
import {setSetting,getSettings} from '../src/lib.js';
import {config,sendNext} from '../src/engine.js';
import {coordinationClient} from '../src/coordination.js';
import {flushSuppressions} from '../src/suppression-sync.js';
import {classify} from '../src/smtp.js';
const iso=t=>new Date(t).toISOString();
async function ready(e){
 await setSetting(e,'postal_address','PO Box 1');
 await setSetting(e,'gmail_user','sender@gmail.com');await setSetting(e,'gmail_pass','password');
 await e.DB.prepare(`INSERT INTO leads (source,source_id,product,url,domain,status,findings,email,posted_at,created_at)
 VALUES ('hn','id','Z','https://z.test','z.test','ready','[{"short":"s","detail":"d"}]','hi@z.test',?,?)`).bind(iso(TUESDAY-86400000),iso(TUESDAY)).run();
 return config(e,await getSettings(e));
}
const select=async e=>e.DB.prepare("SELECT * FROM leads WHERE domain='z.test'").first();
const suppression=async(e,target,reason='unsubscribed')=>e.DB.prepare('INSERT INTO suppress(target,reason,at) VALUES (?,?,?)').bind(target,reason,iso(TUESDAY)).run();

test('migration backfills old suppressions, keeps acknowledgements on repeat, and captures new and updated entries',async()=>{
 const e=mkEnv(),db=e.DB.raw;
 db.exec('DROP TRIGGER coordination_suppress_insert; DROP TRIGGER coordination_suppress_update; DROP TABLE coordination_suppression_outbox');
 await suppression(e,'old@example.test');
 const migration=readFileSync(new URL('../migrations/0001_coordination_suppression_outbox.sql',import.meta.url),'utf8');
 db.exec(migration);
 const transmitted=[];
 assert.equal(await flushSuppressions(e.DB,async(op,data)=>{transmitted.push([op,data]);return true}),true);
 assert.deepEqual(transmitted,[['suppress',{recipient:'old@example.test',reason:'opt-out'}]]);
 db.exec(migration);
 assert.equal(db.prepare('SELECT revision-acknowledged_revision AS n FROM coordination_suppression_outbox').get().n,0);
 await suppression(e,'@example.test','reply-stop');
 assert.equal(await flushSuppressions(e.DB,async(op,data)=>{transmitted.push([op,data]);return true}),true);
 assert.deepEqual(transmitted.at(-1),['suppress',{domain:'example.test',reason:'reply-stop'}]);
 db.prepare("UPDATE suppress SET reason='bounced' WHERE target='old@example.test'").run();
 assert.equal(db.prepare("SELECT revision-acknowledged_revision AS n FROM coordination_suppression_outbox WHERE target='old@example.test'").get().n,1);
});

test('remote denial, missing migration and batch overflow fail closed without altering lead',async()=>{
 for(const mode of ['reject','missing','overflow']){
  const e=mkEnv(), c=await ready(e),smtp=fakeSmtp();
  if(mode==='missing')e.DB.raw.exec('DROP TABLE coordination_suppression_outbox');
  else for(let i=0;i<(mode==='overflow'?9:1);i++)await suppression(e,`u${i}@example.test`);
  e.MAIL_COORDINATOR_TEST=async op=> mode==='reject' ? op!=='suppress' : true;
  const before=await select(e),r=await sendNext(e,c,{now:TUESDAY,smtpOpen:smtp});
  assert.equal(r.sent,false); assert.equal(r.why,'suppression synchronization pending');
  assert.equal(smtp.sent.length,0);assert.deepEqual(await select(e),before);
 }
});

test('suppression updated in flight is not incorrectly acknowledged',async()=>{
 const e=mkEnv();await suppression(e,'x@example.test','unsubscribed');let calls=0;
 assert.equal(await flushSuppressions(e.DB,async()=>{calls++;e.DB.raw.prepare("UPDATE suppress SET reason='bounced' WHERE target='x@example.test'").run();return true}),false);
 assert.equal(calls,1);
 assert.equal(e.DB.raw.prepare('SELECT revision-acknowledged_revision AS n FROM coordination_suppression_outbox').get().n,2);
 assert.equal(await flushSuppressions(e.DB,async()=>true),true);
});

test('simultaneous attempts on same lead never both reach SMTP',async()=>{
 const e=mkEnv(),c=await ready(e),smtp=fakeSmtp();let reserves=0,release;
 const gate=new Promise(r=>release=r);
 e.MAIL_COORDINATOR_TEST=async op=>{if(op==='reserve'){reserves++;if(reserves===2)release();await gate;}return true;};
 const out=await Promise.all([sendNext(e,c,{now:TUESDAY,smtpOpen:smtp}),sendNext(e,c,{now:TUESDAY,smtpOpen:smtp})]);
 assert.equal(out.filter(x=>x.sent).length,1);assert.equal(smtp.sent.length,1);
});

test('stop or pause while consuming prevents SMTP, with stop state preserved',async()=>{
 for(const change of ['stop','pause','other-suppression']){
  const e=mkEnv(),c=await ready(e),smtp=fakeSmtp();
  e.MAIL_COORDINATOR_TEST=async op=>{
   if(op==='consume'){
    if(change==='stop'){await suppression(e,'hi@z.test');await e.DB.prepare("UPDATE leads SET status='unsubscribed' WHERE domain='z.test'").run();}
    else if(change==='pause')await setSetting(e,'mail_paused','owner pause');
    else await suppression(e,'another@example.test');
   }
   return true;
  };
  const r=await sendNext(e,c,{now:TUESDAY,smtpOpen:smtp});
  assert.equal(r.sent,false);assert.equal(smtp.sent.length,0);
  assert.equal((await select(e)).status,change==='stop'?'unsubscribed':'ready');
 }
});

test('persistence failure after SMTP acceptance leaves claimed lead quarantined, not retried',async()=>{
 const e=mkEnv(),c=await ready(e),smtp=fakeSmtp(),orig=e.DB.prepare;
 e.DB.prepare=sql=>{if(sql.startsWith('INSERT INTO outbox'))throw Error('D1 failure');return orig(sql)};
 await assert.rejects(()=>sendNext(e,c,{now:TUESDAY,smtpOpen:smtp}),/D1 failure/);
 assert.equal((await select(e)).status,'sending');assert.equal(smtp.sent.length,1);
 e.DB.prepare=orig;assert.equal((await sendNext(e,c,{now:TUESDAY+1000,smtpOpen:smtp})).sent,false);
 assert.equal(smtp.sent.length,1);
});

test('definitive RCPT rejection enters durable suppression outbox; teardown error after success does not undo acceptance',async()=>{
 const e=mkEnv(),c=await ready(e);
 const reject=async()=>({async send(){throw classify('rcpt',{code:550,lines:['5.1.1 unknown recipient']})},async quit(){throw Error('close failed')}});
 assert.equal((await sendNext(e,c,{now:TUESDAY,smtpOpen:reject})).sent,false);
 assert.equal((await select(e)).status,'bounced');
 assert.equal(e.DB.raw.prepare("SELECT reason FROM coordination_suppression_outbox WHERE target='hi@z.test'").get().reason,'bounced');
 const e2=mkEnv(),c2=await ready(e2);
 const accepted=async()=>({async send(){return '250 accepted'},async quit(){throw Error('close failed')}});
 assert.equal((await sendNext(e2,c2,{now:TUESDAY,smtpOpen:accepted})).sent,true);
 assert.equal((await select(e2)).status,'contacted');
});

test('coordinator transport errors and malformed replies are denied without leaking data',async()=>{
 const env={MAIL_COORDINATOR_URL:'https://coldcode-mail-coordinator.example.workers.dev',MAIL_COORDINATOR_TOKEN:'x'.repeat(64)};
 for(const fetcher of [async()=>{throw new DOMException('aborted','AbortError')},async()=>new Response('invalid',{status:200}),async()=>new Response('{"ok":true}',{status:200}),async()=>new Response('',{status:500})]){
  assert.equal(await coordinationClient(env,fetcher)('reserve',{recipient:'test@example.test'}),false);
 }
 assert.equal(coordinationClient({...env,MAIL_COORDINATOR_URL:'https://attacker.test/'},async()=>{}),null);
});
