import test from "node:test";
import assert from "node:assert/strict";
import { tick, hunt, scanSome, sendNext, config, checkReplies, manualDrafts, inWindow } from "../src/engine.js";
import { setSetting, getSettings, unsubToken } from "../src/lib.js";
import worker from "../src/index.js";
import { env as mkEnv, fakeWeb, fakeSmtp, fakeImap, decodeBody, TUESDAY } from "./helpers.mjs";

const DAY = 86400e3;
const iso = (t) => new Date(t).toISOString();

function hnWeb(now, extra = {}) {
  const t = Math.floor(now / 1000) - 3600;
  return fakeWeb({
    [`https://hn.algolia.com/api/v1/search_by_date?tags=(show_hn,launch_hn)&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor(now / 1000) - 4 * 86400}`)}&hitsPerPage=100&page=0`]: {
      body: { nbPages: 1, hits: [
        { objectID: "11", title: "Show HN: Sendly – email for dentists", url: "https://sendly.dev/", story_text: "I built it with Cursor in 3 weeks.", author: "sam", points: 12, created_at_i: t },
        { objectID: "12", title: "Show HN: Quiet – a calm notes app", url: "https://quiet.app/", story_text: "Built with Lovable.", author: "q", points: 3, created_at_i: t },
        { objectID: "13", title: "Show HN: Tool", url: "https://github.com/x/tool", author: "z", points: 90, created_at_i: t },
      ] },
    },
    "https://hacker-news.firebaseio.com/v0/user/sam.json": { body: { id: "sam", about: "" } },
    "https://hacker-news.firebaseio.com/v0/user/q.json": { body: { id: "q", about: "" } },
    "https://sendly.dev/": { body: '<title>Sendly</title><meta property="og:image" content="/og.png"><p>Email for dentists. $19 per month.</p><a href="/docs">Docs</a><a href="mailto:hello@sendly.dev">Say hi</a>' },
    "https://sendly.dev/og.png": { body: "i", type: "image/png" },
    "https://quiet.app/": { body: '<title>Vite + React</title><meta name="description" content="d"><p>Calm notes for busy people. Sign up free. Lorem ipsum dolor sit amet.</p><a href="https://quiet.app/contact">Contact</a>' },
    "https://quiet.app/contact": { body: "<title>Contact</title><form></form>" },
    ...extra,
  });
}

async function ready(e) {
  await setSetting(e, "postal_address", "PO Box 1, Harare, Zimbabwe");
  await setSetting(e, "gmail_user", "box@gmail.com");
  await setSetting(e, "gmail_pass", "abcd efgh ijkl mnop");
}

test("hunt + scan: own-site launches only; finding + email -> ready; finding + no email -> manual draft", async () => {
  const e = mkEnv();
  const web = hnWeb(TUESDAY);
  const h = await hunt(e, { fetcher: web, now: TUESDAY });
  assert.equal(h.queued, 2);
  await scanSome(e, { fetcher: web, now: TUESDAY, n: 5 });
  const rows = (await e.DB.prepare("SELECT domain, status, email FROM leads ORDER BY domain").all()).results;
  assert.deepEqual(rows.map((r) => [r.domain, r.status, r.email]), [["quiet.app", "manual", ""], ["sendly.dev", "ready", "hello@sendly.dev"]]);
  const drafts = await manualDrafts(e);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].lead.contact_url, "https://quiet.app/contact");
  assert.match(drafts[0].draft.text, /template text/);
  assert.ok((await getSettings(e)).hn_since > 0);
});

test("the bar: a lone cosmetic finding is recorded as minor and nobody is contacted", async () => {
  const e = mkEnv();
  const web = hnWeb(TUESDAY, { "https://sendly.dev/": { body: '<title>Sendly</title><p>Email for dentists. $19 per month.</p><a href="mailto:hello@sendly.dev">Say hi</a>' } });
  await hunt(e, { fetcher: web, now: TUESDAY });
  await scanSome(e, { fetcher: web, now: TUESDAY, n: 5 });
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "minor");
});

test("nothing leaves without postal address + Gmail; window and caps are enforced", async () => {
  const e = mkEnv();
  const web = hnWeb(TUESDAY);
  const smtp = fakeSmtp();
  await hunt(e, { fetcher: web, now: TUESDAY });
  await scanSome(e, { fetcher: web, now: TUESDAY, n: 5 });
  let r = await sendNext(e, config(e, await getSettings(e)), { now: TUESDAY, smtpOpen: smtp });
  assert.equal(r.sent, false);
  assert.match(r.why, /postal address/);
  await ready(e);
  const c = config(e, await getSettings(e));
  r = await sendNext(e, c, { now: Date.parse("2026-11-07T14:00:00Z"), smtpOpen: smtp }); // Saturday
  assert.match(r.why, /window/);
  r = await sendNext(e, c, { now: Date.parse("2026-11-03T07:00:00Z"), smtpOpen: smtp }); // too early
  assert.match(r.why, /window/);
  r = await sendNext(e, c, { now: TUESDAY, smtpOpen: smtp });
  assert.equal(r.sent, true);
  assert.equal(smtp.sent.length, 1);
  const body = decodeBody(smtp.sent[0].mime);
  assert.doesNotMatch(body, /https?:\/\/|www\./, "v2: the first touch carries no links");
  assert.match(body, /Coldread/);
  assert.match(body, /reply "stop"/);
  assert.match(body, /PO Box 1, Harare, Zimbabwe/);
  assert.doesNotMatch(smtp.sent[0].mime, /In-Reply-To/);
  assert.match(smtp.sent[0].mime, /List-Unsubscribe: <mailto:box@gmail\.com\?subject=unsubscribe>, <https:\/\/desk\.example\/u\?e=hello%40sendly\.dev&t=[0-9a-f]{32}>/);
  assert.match(smtp.sent[0].mime, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  assert.equal(smtp.sent[0].o.pass, "abcdefghijklmnop");
  // nothing else owed -> no second send; and the lead is now contacted
  r = await sendNext(e, c, { now: TUESDAY + 60e3, smtpOpen: smtp });
  assert.equal(r.sent, false);
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "contacted");
});

test("hourly and daily caps", async () => {
  const e = mkEnv({ HOURLY_CAP: "2", DAILY_CAP: "3" });
  await ready(e);
  const smtp = fakeSmtp();
  for (let i = 0; i < 6; i++) {
    await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, priority, posted_at, created_at) VALUES ('hn',?,?,?,?,'ready',?,?,?,?,?)")
      .bind(`s${i}`, `P${i}`, `https://p${i}.io/`, `p${i}.io`, JSON.stringify([{ code: "x", short: "s", detail: "d", evidence: "e" }]), `hi@p${i}.io`, i, iso(TUESDAY - DAY), iso(TUESDAY)).run();
  }
  const c = config(e, await getSettings(e));
  const results = [];
  for (let m = 0; m < 6; m++) results.push(await sendNext(e, c, { now: TUESDAY + m * 5 * 60e3, smtpOpen: smtp }));
  assert.equal(smtp.sent.length, 2);
  assert.match(results[2].why, /hourly cap/);
  for (let m = 0; m < 6; m++) await sendNext(e, c, { now: TUESDAY + 3600e3 + m * 60e3, smtpOpen: smtp });
  assert.equal(smtp.sent.length, 3);
  const last = await sendNext(e, c, { now: TUESDAY + 2 * 3600e3, smtpOpen: smtp });
  assert.match(last.why, /daily cap/);
});

test("stale launches are never written to", async () => {
  const e = mkEnv();
  await ready(e);
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, posted_at, created_at) VALUES ('hn','o','Old','https://old.io/','old.io','ready','[{\"short\":\"s\",\"detail\":\"d\"}]','hi@old.io',?,?)").bind(iso(TUESDAY - 30 * DAY), iso(TUESDAY)).run();
  const r = await sendNext(e, config(e, await getSettings(e)), { now: TUESDAY, smtpOpen: fakeSmtp() });
  assert.match(r.why, /nothing owed/);
});

async function contacted(e, firstAt, email = "hello@sendly.dev") {
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, posted_at, created_at, first_at, first_msgid) VALUES ('hn','c','Sendly','https://sendly.dev/','sendly.dev','contacted',?,?,?,?,?,'<m1@x>')")
    .bind(JSON.stringify([{ code: "broken_links", short: "a link returns 404", detail: "the Docs link 404s", evidence: "e" }]), email, iso(firstAt - DAY), iso(firstAt), iso(firstAt)).run();
}

test("v2 sequence: day-7 follow-up with the links, day-14 nudge, same thread, only after a fresh reply check, then silence", async () => {
  const e = mkEnv();
  await ready(e);
  await contacted(e, TUESDAY - 7 * DAY);
  const smtp = fakeSmtp();
  let c = config(e, await getSettings(e));
  let r = await sendNext(e, c, { now: TUESDAY, smtpOpen: smtp });
  assert.equal(r.sent, false, "no follow-up without a fresh reply check");
  await checkReplies(e, c, { open: fakeImap(), now: TUESDAY });
  c = config(e, await getSettings(e));
  assert.equal(c.imapOkAt, "", "bounded check cannot certify full mailbox coverage");
  c.imapOkAt = iso(TUESDAY); // Synthetic external freshness for testing sender/threading only.
  r = await sendNext(e, c, { now: TUESDAY, smtpOpen: smtp });
  assert.equal(r.kind, "follow");
  assert.match(smtp.sent[0].mime, /In-Reply-To: <m1@x>/);
  const t2 = decodeBody(smtp.sent[0].mime);
  assert.match(t2, /https:\/\/coldread-store\.pages\.dev\//);
  assert.doesNotMatch(t2, /attached|Jacaranda/i);
  assert.doesNotMatch(smtp.sent[0].mime, /application\/pdf/);
  r = await sendNext(e, c, { now: TUESDAY + 6 * DAY, smtpOpen: smtp });
  assert.equal(smtp.sent.length, 1, "nothing before day 14");
  await checkReplies(e, c, { open: fakeImap(), now: TUESDAY + 7 * DAY });
  c = config(e, await getSettings(e));
  c.imapOkAt = iso(TUESDAY + 7 * DAY); // Synthetic external freshness for sender test.
  r = await sendNext(e, c, { now: TUESDAY + 7 * DAY, smtpOpen: smtp });
  assert.equal(r.kind, "nudge");
  assert.match(smtp.sent[1].mime, /In-Reply-To: <m1@x>/);
  assert.match(decodeBody(smtp.sent[1].mime), /I won't write again/);
  await checkReplies(e, c, { open: fakeImap(), now: TUESDAY + 21 * DAY });
  c = config(e, await getSettings(e));
  r = await sendNext(e, c, { now: TUESDAY + 21 * DAY, smtpOpen: smtp });
  assert.equal(smtp.sent.length, 2, "three emails at most, ever");
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "nudged");
});
test("a real reply to T1 gets the links once, in-thread; a bounce suppresses the address", async () => {
  const e = mkEnv();
  await ready(e);
  await contacted(e, TUESDAY - 6 * DAY);
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, posted_at, created_at, first_at) VALUES ('hn','d','Gone','https://gone.io/','gone.io','contacted','[]','x@gone.io',?,?,?)").bind(iso(TUESDAY - 3 * DAY), iso(TUESDAY), iso(TUESDAY - 2 * DAY)).run();
  const c = config(e, await getSettings(e));
  const r = await checkReplies(e, c, { open: fakeImap({ texts: { "hello@sendly.dev": "Sounds interesting, what does it cost?\n\nOn Tue, 3 Nov 2026 Courage wrote:\n> If you'd rather not hear from me again, just reply \"stop\"." }, bounceText: "Delivery to x@gone.io failed permanently" }), now: TUESDAY });
  assert.deepEqual([r.replied, r.stopped, r.bounced], [1, 0, 1], "our quoted footer is never read as a stop");
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "reply_link");
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='gone.io'").first()).status, "bounced");
  assert.ok(await e.DB.prepare("SELECT 1 FROM suppress WHERE target='x@gone.io'").first());
  const smtp = fakeSmtp();
  const s1 = await sendNext(e, config(e, await getSettings(e)), { now: TUESDAY, smtpOpen: smtp });
  assert.equal(s1.kind, "link");
  assert.match(smtp.sent[0].mime, /In-Reply-To: <m1@x>/);
  assert.match(decodeBody(smtp.sent[0].mime), /https:\/\/coldread-store\.pages\.dev\//);
  const s2 = await sendNext(e, config(e, await getSettings(e)), { now: TUESDAY + 60e3, smtpOpen: smtp });
  assert.equal(s2.sent, false, "the links go once; then it's the owner's conversation");
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "replied");
});
test("stop replies suppress; out-of-office replies leave the sequence running", async () => {
  const e = mkEnv();
  await ready(e);
  await contacted(e, TUESDAY - 7 * DAY);
  let c = config(e, await getSettings(e));
  let r = await checkReplies(e, c, { open: fakeImap({ texts: { "hello@sendly.dev": "Automatic reply: I am out of the office until Monday." } }), now: TUESDAY });
  assert.deepEqual([r.replied, r.stopped], [0, 0]);
  c = config(e, await getSettings(e));
  c.imapOkAt = iso(TUESDAY); // Synthetic external freshness for sender test.
  const smtp = fakeSmtp();
  assert.equal((await sendNext(e, c, { now: TUESDAY, smtpOpen: smtp })).kind, "follow");
  r = await checkReplies(e, c, { open: fakeImap({ texts: { "hello@sendly.dev": "Stop" } }), now: TUESDAY + DAY });
  assert.equal(r.stopped, 1);
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "unsubscribed");
  assert.ok(await e.DB.prepare("SELECT 1 FROM suppress WHERE target='hello@sendly.dev' AND reason='reply-stop'").first());
});
test("delivery problems are never stops: no-longer-monitored and mailbox-full end quietly; full DSNs are not bounces", async () => {
  const e = mkEnv();
  await ready(e);
  await contacted(e, TUESDAY - 2 * DAY);
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, posted_at, created_at, first_at) VALUES ('hn','f','Full','https://full.io/','full.io','contacted','[]','x@full.io',?,?,?)").bind(iso(TUESDAY - 3 * DAY), iso(TUESDAY), iso(TUESDAY - 2 * DAY)).run();
  const c = config(e, await getSettings(e));
  const r = await checkReplies(e, c, { open: fakeImap({
    texts: { "hello@sendly.dev": "No longer monitored. Please write to team@sendly.dev.\n\nOn Tue, 3 Nov 2026 Courage wrote:\n> reply \"stop\"" },
    bounceText: "The recipient's mailbox is full and can't accept messages now. x@full.io 552 5.2.2 Reply stop" }), now: TUESDAY });
  assert.deepEqual([r.replied, r.stopped, r.bounced, r.undeliverable], [0, 0, 0, 2]);
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='sendly.dev'").first()).status, "undeliverable");
  assert.equal((await e.DB.prepare("SELECT COUNT(*) AS n FROM suppress WHERE reason IN ('reply-stop','bounced')").first()).n, 0, "nothing counts toward the brake");
});
test("two boxes: each lead stays on one box; ramp and brake", async () => {
  const { boxIndex } = await import("../src/replies.js");
  const { outreachRamp, brakeReason } = await import("../src/engine.js");
  assert.equal(boxIndex("a@b.co", 2), boxIndex("A@B.co", 2));
  const spread = new Set(["a@x.io", "b@x.io", "c@x.io", "d@x.io", "e@x.io", "f@x.io"].map((m) => boxIndex(m, 2)));
  assert.equal(spread.size, 2);
  const e = mkEnv({ GMAIL2_USER: "two@gmail.com", GMAIL2_APP_PASSWORD: "qrst uvwx yzab cdef" });
  await ready(e);
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, posted_at, created_at, priority) VALUES ('hn','r','Sendly','https://sendly.dev/','sendly.dev','ready',?,'hello@sendly.dev',?,?,1)")
    .bind(JSON.stringify([{ code: "broken_links", short: "a link returns 404", detail: "the Docs link 404s", evidence: "e" }]), iso(TUESDAY - DAY), iso(TUESDAY)).run();
  const c = config(e, await getSettings(e));
  assert.equal(c.boxes.length, 2);
  const lead = await e.DB.prepare("SELECT email FROM leads WHERE domain='sendly.dev'").first();
  const mine = boxIndex(lead.email, 2);
  const smtp = fakeSmtp();
  assert.equal((await sendNext(e, c, { now: TUESDAY, smtpOpen: smtp, box: 1 - mine })).sent, false, "the other box never takes this lead");
  const r = await sendNext(e, c, { now: TUESDAY, smtpOpen: smtp, box: mine });
  assert.equal(r.sent, true);
  assert.equal(smtp.sent[0].o.user, mine ? "two@gmail.com" : c.boxes[0].user);
  assert.equal(outreachRamp(Date.parse("2026-11-04T12:00:00Z")), 0);
  assert.equal(outreachRamp(Date.parse("2026-11-05T12:00:00Z")), 10);
  assert.equal(outreachRamp(Date.parse("2026-11-12T12:00:00Z")), 25);
  assert.equal(outreachRamp(Date.parse("2026-11-19T12:00:00Z")), 50);
  assert.equal(brakeReason(19, 5, 5), "");
  assert.equal(brakeReason(40, 20, 0), ""); // owner 2026-11-04: a wrong address is not a failure
  assert.match(brakeReason(40, 0, 2), /stop/);
  assert.equal(brakeReason(40, 2, 1), "");
});
test("Gmail refusing the password pauses mail until a new one is saved", async () => {
  const e = mkEnv();
  await ready(e);
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, findings, email, posted_at, created_at) VALUES ('hn','a','A','https://a.io/','a.io','ready','[{\"short\":\"s\",\"detail\":\"d\"}]','hi@a.io',?,?)").bind(iso(TUESDAY - DAY), iso(TUESDAY)).run();
  const bad = async () => { const er = new Error("SMTP auth 535"); er.failure = "auth"; throw er; };
  const r = await sendNext(e, config(e, await getSettings(e)), { now: TUESDAY, smtpOpen: bad });
  assert.equal(r.sent, false);
  const c = config(e, await getSettings(e));
  assert.ok(c.paused);
  assert.match((await sendNext(e, c, { now: TUESDAY + 60e3, smtpOpen: fakeSmtp() })).why, /paused/);
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='a.io'").first()).status, "uncertain", "failed attempts require reconciliation");
});

test("tick: hunts once a day, scans, and sends at most one email per tick", async () => {
  const e = mkEnv();
  await ready(e);
  const web = hnWeb(TUESDAY);
  const smtp = fakeSmtp();
  const r1 = await tick(e, { fetcher: web, now: TUESDAY, force: true, smtpOpen: smtp, imapOpen: fakeImap() });
  assert.equal(r1.hunt.queued, 2);
  const r2 = await tick(e, { fetcher: web, now: TUESDAY + 600e3, force: true, smtpOpen: smtp, imapOpen: fakeImap() });
  assert.equal(r2.hunt, undefined, "second hunt the same day");
  assert.equal(r1.send, undefined, "hunt tick sends nothing");
  assert.equal(r2.scan.length, 2);
  assert.equal(r2.send.sent, true);
  const r3 = await tick(e, { fetcher: web, now: TUESDAY + 1200e3, force: true, smtpOpen: smtp, imapOpen: fakeImap() });
  assert.equal(smtp.sent.length, 1, "one ready lead -> exactly one email across ticks");
  assert.equal(r3.send.sent, false);
  assert.ok(inWindow(config(e, {}), new Date(TUESDAY)));
});

// ---------------------------------------------------------------- routes
const call = (e, path, init = {}) => worker.fetch(new Request(`https://desk.example${path}`, init), e, { waitUntil() {} });

test("public pages render; console needs the password; unsubscribe works with a valid token only", async () => {
  const e = mkEnv();
  const home = await call(e, "/mechanism-audit");
  assert.equal(home.status, 200);
  const h = await home.text();
  assert.match(h, /Coldread/);
  assert.match(h, /coldread-store\.pages\.dev/);
  assert.ok(!/\u2014/.test(h));
  const live = await call(mkEnv({ MA_CHECKOUT_URL: "https://whop.com/checkout/plan_x" }), "/");
  assert.match(await live.text(), /coldread-store\.pages\.dev/);
  assert.equal((await call(e, "/self-check")).status, 200);
  assert.equal((await call(e, "/health")).status, 200);
  assert.equal((await call(e, "/self-check", { method: "HEAD" })).status, 200);
  assert.match(await (await call(e, "/admin")).text(), /type="password"/);
  assert.equal((await call(e, "/admin/run", { method: "POST" })).status, 303);
  const bad = await call(e, "/admin/login", { method: "POST", body: new URLSearchParams({ password: "nope" }) });
  assert.equal(bad.status, 401);
  const ok = await call(e, "/admin/login", { method: "POST", body: new URLSearchParams({ password: "pw-123" }) });
  assert.equal(ok.status, 303);
  const cookie = ok.headers.get("Set-Cookie").split(";")[0];
  const con = await call(e, "/admin", { headers: { Cookie: cookie } });
  assert.match(await con.text(), /Not sending yet/);
  const save = await call(e, "/admin/settings", { method: "POST", headers: { Cookie: cookie, Origin: "https://desk.example" }, body: new URLSearchParams({ postal_address: "PO Box 1", gmail_user: "b@gmail.com", gmail_pass: "abcd efgh ijkl mnop", daily_cap: "8", auto_outreach: "on" }) });
  assert.equal(save.status, 303);
  const raw = (await e.DB.prepare("SELECT v FROM settings WHERE k='gmail_pass'").first()).v;
  assert.ok(raw.startsWith("v1.") && !raw.includes("abcd"), "app password stored sealed");
  assert.match(await (await call(e, "/admin", { headers: { Cookie: cookie } })).text(), /Sending on its own/);
  const xsite = await call(e, "/admin/settings", { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example" }, body: new URLSearchParams({ postal_address: "x" }) });
  assert.equal(xsite.status, 404);
  // unsubscribe
  await e.DB.prepare("INSERT INTO leads (source, source_id, product, url, domain, status, email, created_at) VALUES ('hn','u','U','https://u.io/','u.io','contacted','hi@u.io','x')").run();
  assert.equal((await call(e, "/u?e=hi%40u.io&t=forged")).status, 400);
  const t = await unsubToken(e, "hi@u.io");
  assert.equal((await call(e, `/u?e=hi%40u.io&t=${t}`, { method: "POST" })).status, 200);
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='u.io'").first()).status, "unsubscribed");
  assert.ok(await e.DB.prepare("SELECT 1 FROM suppress WHERE target='hi@u.io'").first());
});

test("partial inbox check never authorizes follow-ups; an earlier stop beats a later reply", async () => {
  const e = mkEnv(); await ready(e); await contacted(e, TUESDAY - 7 * DAY);
  await setSetting(e, "imap_ok_at", iso(TUESDAY));
  const c = config(e, await getSettings(e));
  const open = async () => ({
    async examine() {},
    async uidSearch(q) { return /mailer-daemon/i.test(q) ? [] : [1, 2]; },
    async fetchText() { return [{ uid: 1, text: "Please stop emailing me." }, { uid: 2, text: "Thanks for your note." }]; },
    async logout() {},
  });
  const r = await checkReplies(e, c, { open, now: TUESDAY });
  assert.equal(r.stopped, 1);
  assert.equal((await getSettings(e)).imap_ok_at, "");
  assert.ok(await e.DB.prepare("SELECT 1 FROM suppress WHERE target='hello@sendly.dev'").first());
});

test("an overfull lead set or incomplete fetch cannot leave a fresh IMAP stamp", async () => {
  const e = mkEnv(); await ready(e);
  for (let i=0; i<41; i++) await e.DB.prepare("INSERT INTO leads (source,source_id,product,url,domain,status,findings,email,posted_at,created_at,first_at) VALUES ('hn',?,?,?,?,'contacted','[]',?,?,?,?)")
    .bind(`id${i}`, `P${i}`, `https://site${i}.test`, `site${i}.test`, `a@site${i}.test`, iso(TUESDAY-DAY), iso(TUESDAY-DAY), iso(TUESDAY-DAY)).run();
  await setSetting(e, "imap_ok_at", iso(TUESDAY));
  const c = config(e, await getSettings(e));
  await assert.rejects(() => checkReplies(e,c,{open:fakeImap(),now:TUESDAY}), /coverage limit/);
  assert.equal((await getSettings(e)).imap_ok_at, "");
  const e2=mkEnv(); await ready(e2); await contacted(e2,TUESDAY-DAY);
  await setSetting(e2, "imap_ok_at", iso(TUESDAY));
  const bad=async()=>({async examine(){},async uidSearch(q){return /mailer-daemon/i.test(q)?[]:[1,2]},async fetchText(){return [{uid:2,text:"Hello"}]},async logout(){}});
  const c2=config(e2,await getSettings(e2));
  await assert.rejects(()=>checkReplies(e2,c2,{open:bad,now:TUESDAY}), /incomplete direct-message fetch/);
  assert.equal((await getSettings(e2)).imap_ok_at, "");
});

test("delivery report older than the latest ten is examined", async () => {
  const e=mkEnv(); await ready(e); await contacted(e,TUESDAY-DAY);
  const reports=Array.from({length:11},(_,i)=>({uid:i+100,text:i===0?"Delivery to hello@sendly.dev failed permanently: user unknown 550 5.1.1":"Other delivery report"}));
  const open=async()=>({async examine(){},async uidSearch(q){return /mailer-daemon/i.test(q)?reports.map(r=>r.uid):[]},async fetchText(){return reports},async logout(){}});
  const r=await checkReplies(e,config(e,await getSettings(e)),{open,now:TUESDAY});
  assert.equal(r.bounced,1);
  assert.ok(await e.DB.prepare("SELECT 1 FROM suppress WHERE target='hello@sendly.dev'").first());
  assert.equal((await getSettings(e)).imap_ok_at, "");
});

test('Coldread coordination is fail-closed and leaves lead unchanged on denial', async()=>{
  for(const deny of ['missing','reserve','consume']) {
    const e=mkEnv();await ready(e);
    await e.DB.prepare("INSERT INTO leads (source,source_id,product,url,domain,status,findings,email,posted_at,created_at) VALUES ('hn','z','Z','https://z.test','z.test','ready','[{\"short\":\"s\",\"detail\":\"d\"}]','hi@z.test',?,?)").bind(iso(TUESDAY-DAY),iso(TUESDAY)).run();
    if(deny==='missing')delete e.MAIL_COORDINATOR_TEST;else e.MAIL_COORDINATOR_TEST=async op=>op!==deny;
    const smtp=fakeSmtp(),before=await e.DB.prepare("SELECT * FROM leads WHERE domain='z.test'").first();
    const result=await sendNext(e,config(e,await getSettings(e)),{now:TUESDAY,smtpOpen:smtp});
    assert.equal(result.sent,false);assert.equal(smtp.sent.length,0);
    assert.deepEqual(await e.DB.prepare("SELECT * FROM leads WHERE domain='z.test'").first(),before);
  }
});

test('Coldread quarantines uncertain SMTP outcomes and never automatically retries',async()=>{
  const e=mkEnv();await ready(e);
  await e.DB.prepare("INSERT INTO leads (source,source_id,product,url,domain,status,findings,email,posted_at,created_at) VALUES ('hn','z','Z','https://z.test','z.test','ready','[{\"short\":\"s\",\"detail\":\"d\"}]','hi@z.test',?,?)").bind(iso(TUESDAY-DAY),iso(TUESDAY)).run();
  let sends=0;const bad=async()=>({async send(){sends++;throw Error('connection lost after DATA')},async quit(){}});
  await sendNext(e,config(e,await getSettings(e)),{now:TUESDAY,smtpOpen:bad});
  assert.equal((await e.DB.prepare("SELECT status FROM leads WHERE domain='z.test'").first()).status,'uncertain');
  assert.equal((await e.DB.prepare("SELECT status FROM outbox WHERE to_email='hi@z.test'").first()).status,'uncertain');
  await sendNext(e,config(e,await getSettings(e)),{now:TUESDAY+60000,smtpOpen:bad});assert.equal(sends,1);
});
