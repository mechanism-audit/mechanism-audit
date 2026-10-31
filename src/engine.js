// The autonomous loop (cron every 10 minutes). Each tick does a little, so it stays inside the Workers free
// plan (50 subrequests, 50 D1 queries per invocation) and nothing ever goes out in a burst.
//   1. hunt     once a day (after 05:00 UTC): new Show HN launches -> leads
//   2. scan     up to 2 leads: polite passive look -> findings + published contact
//   3. replies  hourly while sending: IMAP check; a reply or a bounce stops everything for that lead
//   4. send     at most ONE email per tick, inside the window, under the hourly and daily caps,
//               follow-ups owed first, then the freshest, best-fitting first touch
// No finding -> no message. No published email -> a ready draft in the console (contact form / LinkedIn).
import { fetchShowHN, fetchProductHunt, leadFromHit, hnProfileEmails } from "./hunt.js";
import { scanSite } from "./scan.js";
import { firstTouch, followUp, manualDraft, withPostal } from "./compose.js";
import { SmtpSession, buildMime } from "./smtp.js";
import { ImapSession, imapDate } from "./imap.js";
import { nowIso, today, getSettings, setSetting, logEvent, unsubToken } from "./lib.js";

const num = (v, d) => (Number.isFinite(Number(v)) && String(v).trim() !== "" ? Number(v) : d);
const DAY = 86400e3;

export function config(env, s = {}) {
  const auto = String(s.auto_outreach ?? env.AUTO_OUTREACH ?? "on").toLowerCase();
  return {
    auto: auto === "on" || auto === "true" || auto === "1",
    postal: String(s.postal_address || env.POSTAL_ADDRESS || "").trim(),
    gmailUser: String(s.gmail_user || env.GMAIL_USER || "").trim(),
    gmailPass: String(s.gmail_pass || env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, ""),
    paused: s.mail_paused || "",
    daily: num(s.daily_cap, num(env.DAILY_CAP, 10)),
    hourly: num(env.HOURLY_CAP, 3),
    startH: num(env.SEND_START_UTC, 13),
    endH: num(env.SEND_END_UTC, 17),
    followDays: num(env.FOLLOWUP_DAYS, 5),
    freshDays: num(env.FRESH_DAYS, 10),
    fromName: env.FROM_NAME || "Courage Garikai",
    imapOkAt: s.imap_ok_at || "",
    site: String(env.SITE_URL || "").replace(/\/$/, ""),
  };
}

/** Everything that must be true before a single email leaves. */
export function blockers(c) {
  const b = [];
  if (!c.postal) b.push("postal address (the law asks for one in every cold email)");
  if (!c.gmailUser || !c.gmailPass) b.push("Gmail address and app password");
  if (!c.auto) b.push("auto outreach is switched off");
  if (c.paused) b.push(`mail paused: ${c.paused}`);
  return b;
}

export function inWindow(c, d = new Date()) {
  const wd = d.getUTCDay();
  const h = d.getUTCHours();
  return wd >= 1 && wd <= 5 && h >= c.startH && h < c.endH;
}

// ---------------------------------------------------------------- 1. hunt
export async function hunt(env, { fetcher = fetch, now = Date.now(), s = null } = {}) {
  s = s || await getSettings(env);
  const since = num(s.hn_since, Math.floor(now / 1000) - 4 * 86400);
  const hits = await fetchShowHN(since, { fetcher });
  let leads = hits.map(leadFromHit).filter(Boolean);
  try { leads.push(...await fetchProductHunt(env.PH_TOKEN, { fetcher })); } catch (e) { await logEvent(env, "hunt", `Product Hunt skipped: ${e.message}`); }
  // one lead per domain; best first; strong AI fit and own site only; cap inserts per run (D1 query budget)
  const byDomain = new Map();
  for (const l of leads) { const o = byDomain.get(l.domain); if (!o || l.priority > o.priority) byDomain.set(l.domain, l); }
  leads = [...byDomain.values()].sort((a, b) => b.priority - a.priority).slice(0, 20);
  const t = nowIso();
  if (leads.length) {
    await env.DB.batch(leads.map((l) => env.DB.prepare(
      "INSERT OR IGNORE INTO leads (source, source_id, title, product, url, domain, author, points, ai_level, ai_tool, ai_phrase, priority, posted_at, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?)",
    ).bind(l.source, l.source_id, l.title, l.product, l.url, l.domain, l.author, l.points, l.ai_level, l.ai_tool, l.ai_phrase, l.priority, l.posted_at, t, t)));
  }
  const maxT = hits.reduce((m, h) => Math.max(m, Number(h.created_at_i || 0)), since);
  await setSetting(env, "hn_since", String(maxT));
  await setSetting(env, "hunt_day", today(new Date(now)));
  await logEvent(env, "hunt", `${hits.length} Show HN launches since last run; ${leads.length} with their own site queued for a look`);
  return { hits: hits.length, queued: leads.length };
}

// ---------------------------------------------------------------- 2. scan
/** The bar for writing to a founder: one moderate finding, or two minor ones together. A lone cosmetic nit
 *  (say, no link-preview tags) is true but not a reason to interrupt someone. */
export const worthWriting = (findings) => findings.some((f) => (f.sev || 0) >= 2) || findings.length >= 2;
export async function scanSome(env, { fetcher = fetch, n = 2, now = Date.now() } = {}) {
  const cutoff = new Date(now - 14 * DAY).toISOString();
  const { results } = await env.DB.prepare("SELECT * FROM leads WHERE status = 'new' AND posted_at >= ? ORDER BY priority DESC, posted_at DESC LIMIT ?").bind(cutoff, n).all();
  const out = [];
  for (const lead of results || []) {
    const hnEmails = lead.source === "hn" ? await hnProfileEmails(lead.author, { fetcher }).catch(() => []) : [];
    let r;
    try { r = await scanSite(lead, { fetcher, budget: { left: 18 }, hnEmails }); }
    catch (e) { r = { ok: false, findings: [], error: String(e && e.message || e).slice(0, 200) }; }
    let status;
    if (r.blocked) status = "blocked";
    else if (!r.ok) status = lead.attempts >= 1 ? "error" : "new";
    else if (!r.findings.length) status = "clean";
    else if (!worthWriting(r.findings)) status = "minor";
    else if (lead.ai_level === "none" && !r.commercial) status = "not_fit";
    else status = r.email ? "ready" : "manual";
    await env.DB.prepare("UPDATE leads SET status=?, findings=?, email=?, email_how=?, contact_url=?, commercial=?, attempts=attempts+1, error=?, scanned_at=?, updated_at=? WHERE id=?")
      .bind(status, JSON.stringify(r.findings || []), r.email || "", r.emailHow || "", r.contactUrl || "", r.commercial ? 1 : 0, r.error || "", nowIso(), nowIso(), lead.id).run();
    out.push({ domain: lead.domain, status, findings: (r.findings || []).map((f) => f.code), email: !!r.email });
  }
  return out;
}

// ---------------------------------------------------------------- 3. replies + bounces (read-only IMAP)
export async function checkReplies(env, c, { open = (o) => ImapSession.open(o), now = Date.now() } = {}) {
  const { results } = await env.DB.prepare("SELECT id, email, first_at FROM leads WHERE status IN ('contacted','followed') AND email != '' AND first_at >= ? ORDER BY first_at DESC LIMIT 25")
    .bind(new Date(now - 21 * DAY).toISOString()).all();
  if (!results || !results.length) { await setSetting(env, "imap_ok_at", new Date(now).toISOString()); c.imapOkAt = new Date(now).toISOString(); return { checked: 0 }; }
  const imap = await open({ host: env.IMAP_HOST || "imap.gmail.com", user: c.gmailUser, pass: c.gmailPass });
  const replied = [];
  const bounced = [];
  try {
    await imap.examine("INBOX");
    const oldest = results.reduce((m, l) => Math.min(m, Date.parse(l.first_at)), now);
    const since = imapDate(new Date(oldest - DAY));
    for (const l of results) {
      const uids = await imap.uidSearch(`SINCE ${since} FROM "${l.email.replace(/"/g, "")}"`);
      if (uids.length) replied.push(l);
    }
    const bUids = (await imap.uidSearch(`SINCE ${since} FROM "mailer-daemon"`)).slice(-10);
    if (bUids.length) {
      const texts = (await imap.fetchText(bUids)).map((m) => m.text.toLowerCase()).join("\n");
      for (const l of results) if (!replied.includes(l) && texts.includes(l.email.toLowerCase())) bounced.push(l);
    }
  } finally { await imap.logout(); }
  await setSetting(env, "imap_ok_at", new Date(now).toISOString());
  c.imapOkAt = new Date(now).toISOString();
  for (const l of replied) {
    await env.DB.prepare("UPDATE leads SET status='replied', replied_at=?, updated_at=? WHERE id=?").bind(nowIso(), nowIso(), l.id).run();
    await logEvent(env, "reply", `${l.email} replied. Over to you: answer it from Gmail.`);
  }
  for (const l of bounced) {
    await env.DB.prepare("UPDATE leads SET status='bounced', updated_at=? WHERE id=?").bind(nowIso(), l.id).run();
    await env.DB.prepare("INSERT OR IGNORE INTO suppress (target, reason, at) VALUES (?, 'bounced', ?)").bind(l.email.toLowerCase(), nowIso()).run();
  }
  return { checked: results.length, replied: replied.length, bounced: bounced.length };
}

// ---------------------------------------------------------------- 4. send (one per tick)
async function sentCounts(env, now) {
  const r = await env.DB.prepare("SELECT SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS day, SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS hour FROM outbox WHERE status='sent' AND kind IN ('first','follow')")
    .bind(`${today(new Date(now))}T00:00:00`, new Date(now - 3600e3).toISOString()).first();
  return { day: Number(r && r.day || 0), hour: Number(r && r.hour || 0) };
}
async function suppressed(env, email) {
  const e = String(email).toLowerCase();
  const r = await env.DB.prepare("SELECT target FROM suppress WHERE target IN (?, ?) LIMIT 1").bind(e, `@${e.split("@")[1]}`).first();
  return !!r;
}

/** Pick the next message owed: a due follow-up first, then the best fresh first touch. Pure DB read. */
export async function nextMessage(env, c, now = Date.now()) {
  // a follow-up only goes out if the inbox was checked for a reply in the last 2 hours
  const inboxFresh = c.imapOkAt && now - Date.parse(c.imapOkAt) < 2 * 3600e3;
  const due = !inboxFresh ? null : await env.DB.prepare("SELECT * FROM leads WHERE status='contacted' AND follow_at IS NULL AND first_at <= ? ORDER BY first_at LIMIT 1")
    .bind(new Date(now - c.followDays * DAY).toISOString()).first();
  if (due) return { kind: "follow", lead: due };
  const fresh = await env.DB.prepare("SELECT * FROM leads WHERE status='ready' AND posted_at >= ? ORDER BY priority DESC, posted_at DESC LIMIT 1")
    .bind(new Date(now - c.freshDays * DAY).toISOString()).first();
  return fresh ? { kind: "first", lead: fresh } : null;
}

export async function sendNext(env, c, { now = Date.now(), smtpOpen = (o) => SmtpSession.open(o) } = {}) {
  const b = blockers(c);
  if (b.length) return { sent: false, why: `waiting for: ${b.join("; ")}` };
  if (!inWindow(c, new Date(now))) return { sent: false, why: "outside the sending window" };
  const k = await sentCounts(env, now);
  if (k.day >= c.daily) return { sent: false, why: `daily cap reached (${k.day}/${c.daily})` };
  if (k.hour >= c.hourly) return { sent: false, why: `hourly cap reached (${k.hour}/${c.hourly})` };
  const nm = await nextMessage(env, c, now);
  if (!nm) return { sent: false, why: "nothing owed" };
  const { lead, kind } = nm;
  if (await suppressed(env, lead.email)) {
    await env.DB.prepare("UPDATE leads SET status='unsubscribed', updated_at=? WHERE id=?").bind(nowIso(), lead.id).run();
    return { sent: false, why: "suppressed" };
  }
  const findings = JSON.parse(lead.findings || "[]");
  const unsub = `${c.site}/u?e=${encodeURIComponent(lead.email)}&t=${await unsubToken(env, lead.email)}`;
  const msg = kind === "first" ? firstTouch(lead, findings, env, unsub) : followUp(lead, findings, env, unsub);
  const text = withPostal(msg.text, c.postal);
  const msgId = `<${crypto.randomUUID()}@jacarandalabs.pages.dev>`;
  const mime = buildMime({
    from: c.gmailUser, fromName: `${c.fromName}, Jacaranda Labs`, to: lead.email, subject: msg.subject, text,
    messageId: msgId, listUnsubscribe: unsub, listUnsubscribeMailto: c.gmailUser,
  }).replace("MIME-Version: 1.0", kind === "follow" && lead.first_msgid ? `In-Reply-To: ${lead.first_msgid}\r\nReferences: ${lead.first_msgid}\r\nMIME-Version: 1.0` : "MIME-Version: 1.0");
  let status = "sent";
  let error = "";
  try {
    const s = await smtpOpen({ host: env.SMTP_HOST || "smtp.gmail.com", port: 465, user: c.gmailUser, pass: c.gmailPass, helo: "jacarandalabs.pages.dev" });
    try { await s.send(c.gmailUser, lead.email, mime); } finally { await s.quit(); }
  } catch (e) {
    status = "failed";
    error = String(e && e.message || e).slice(0, 300);
    if (e && e.failure === "auth") await setSetting(env, "mail_paused", "Gmail refused the app password. Paste a fresh one in Settings.");
    else if (e && e.failure === "policy") await setSetting(env, "mail_paused", `Gmail limit or policy refusal at ${nowIso()}. Resume in Settings after a few hours.`);
  }
  await env.DB.prepare("INSERT INTO outbox (lead_id, kind, to_email, subject, body, status, error, message_id, created_at, sent_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(lead.id, kind, lead.email, msg.subject, text, status, error, msgId, nowIso(), status === "sent" ? new Date(now).toISOString() : null).run();
  if (status === "sent") {
    if (kind === "first") await env.DB.prepare("UPDATE leads SET status='contacted', first_at=?, first_msgid=?, updated_at=? WHERE id=?").bind(new Date(now).toISOString(), msgId, nowIso(), lead.id).run();
    else await env.DB.prepare("UPDATE leads SET status='followed', follow_at=?, updated_at=? WHERE id=?").bind(new Date(now).toISOString(), nowIso(), lead.id).run();
  } else if (e_isRecipient(error)) {
    await env.DB.prepare("UPDATE leads SET status='bounced', updated_at=? WHERE id=?").bind(nowIso(), lead.id).run();
  }
  return { sent: status === "sent", kind, to: lead.email, error };
}
const e_isRecipient = (err) => /SMTP rcpt 5\d\d/.test(err);

// ---------------------------------------------------------------- the tick
export async function tick(env, { fetcher = fetch, now = Date.now(), force = false, smtpOpen, imapOpen } = {}) {
  const report = {};
  const s = await getSettings(env);
  const c = config(env, s);
  const d = new Date(now);
  try {
    if ((force || d.getUTCHours() >= 5) && s.hunt_day !== today(d)) report.hunt = await hunt(env, { fetcher, now, s });
  } catch (e) { report.hunt = { error: e.message }; await logEvent(env, "error", `hunt: ${e.message}`); }
  if (report.hunt) return report; // the hunt tick does nothing else (D1 allows 50 queries per invocation on the free plan)
  try { report.scan = await scanSome(env, { fetcher, now, n: 2 }); }
  catch (e) { report.scan = { error: e.message }; await logEvent(env, "error", `scan: ${e.message}`); }
  // daily tidy: launches older than the freshness window are no longer news; drafts older than 21 days expire
  if (s.tidy_day !== today(d)) {
    await env.DB.prepare("UPDATE leads SET status='stale', updated_at=? WHERE status='ready' AND posted_at < ?").bind(nowIso(), new Date(now - c.freshDays * DAY).toISOString()).run();
    await env.DB.prepare("UPDATE leads SET status='stale', updated_at=? WHERE status='manual' AND posted_at < ?").bind(nowIso(), new Date(now - 21 * DAY).toISOString()).run();
    await env.DB.prepare("DELETE FROM events WHERE at < ?").bind(new Date(now - 30 * DAY).toISOString()).run();
    await setSetting(env, "tidy_day", today(d));
  }
  const ready = !blockers(c).length;
  if (ready && (force || inWindow(c, d))) {
    const hourKey = d.toISOString().slice(0, 13);
    if (force || s.imap_hour !== hourKey) {
      try { report.replies = await checkReplies(env, c, { open: imapOpen, now }); }
      catch (e) { report.replies = { error: e.message }; await logEvent(env, "error", `reply check: ${e.message}`); }
      await setSetting(env, "imap_hour", hourKey);
    }
    // gentle jitter: about 6 in 10 ticks, so sends land at human, uneven times
    if (force || Math.random() < 0.6) report.send = await sendNext(env, c, { now, smtpOpen });
  } else report.send = { sent: false, why: ready ? "outside the sending window" : `waiting for: ${blockers(c).join("; ")}` };
  if (report.send && report.send.sent) await logEvent(env, "sent", `${report.send.kind} to ${report.send.to}`);
  return report;
}

/** Leads without a published email: drafts for you to paste into a contact form or LinkedIn. */
export async function manualDrafts(env, limit = 10) {
  const { results } = await env.DB.prepare("SELECT * FROM leads WHERE status='manual' ORDER BY priority DESC, posted_at DESC LIMIT ?").bind(limit).all();
  return (results || []).map((l) => ({ lead: l, draft: manualDraft(l, JSON.parse(l.findings || "[]"), env) }));
}
