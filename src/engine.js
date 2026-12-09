// The autonomous loop (cron every 10 minutes). Each tick does a little, so it stays inside the Workers free
// plan (50 subrequests, 50 D1 queries per invocation) and nothing ever goes out in a burst.
//   1. hunt     once a day (after 05:00 UTC): new Show HN launches -> leads
//   2. scan     up to 2 leads: polite passive look -> findings + published contact
//   3. replies  hourly while sending: IMAP check; a reply or a bounce stops everything for that lead
//   4. send     at most ONE email per tick, inside the window, under the hourly and daily caps,
//               follow-ups owed first, then the freshest, best-fitting first touch
// No finding -> no message. No published email -> a ready draft in the console (contact form / LinkedIn).
import { coordinationClient } from "./coordination.js";
import { scanHistoryFolder, hasHistoryHold } from "./imap-history.js";
import { flushSuppressions, hasPendingSuppressions } from "./suppression-sync.js";
import { fetchShowHN, fetchProductHunt, leadFromHit, hnProfileEmails } from "./hunt.js";
import { scanSite } from "./scan.js";
import { firstTouch, followUp, nudge, linkReply, manualDraft, withPostal } from "./compose.js";
import { decodeBody, ownWords, boxIndex, classifyInbound } from "./replies.js";
import { SmtpSession, SmtpError, buildMime } from "./smtp.js";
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
    // outreach v2 (owner 2026-11-04): two personal Gmail boxes; each lead stays on one box (boxIndex)
    boxes: [
      { user: String(s.gmail_user || env.GMAIL_USER || "").trim(), pass: String(s.gmail_pass || env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "") },
      { user: String(s.gmail2_user || env.GMAIL2_USER || "").trim(), pass: String(s.gmail2_pass || env.GMAIL2_APP_PASSWORD || "").replace(/\s+/g, "") },
    ].filter((b) => b.user && b.pass),
    paused: s.mail_paused || "",
    // the day's cap is the ramp (10/25/50 from 5 Nov 2026), never above the console/env cap
    dailyCap: num(s.daily_cap, num(env.DAILY_CAP, 50)),
    daily: Math.min(num(s.daily_cap, num(env.DAILY_CAP, 50)), outreachRamp(Date.now(), env.OUTREACH_START || undefined)),
    hourly: num(env.HOURLY_CAP, 6),
    startH: num(env.SEND_START_UTC, 8),
    endH: num(env.SEND_END_UTC, 18),
    followDays: num(env.FOLLOWUP_DAYS, 7),
    freshDays: num(env.FRESH_DAYS, 10),
    fromName: env.FROM_NAME || "Courage Garikai",
    imapOkAt: s.imap_ok_at || "",
    site: String(env.SITE_URL || "").replace(/\/$/, ""),
  };
}

export function outreachRamp(now = Date.now(), start = "2026-11-05") {
  const days = Math.floor((now - Date.parse(`${start}T00:00:00Z`)) / DAY);
  return days < 0 ? 0 : days < 7 ? 10 : days < 14 ? 25 : 50;
}
export function brakeReason(sent, bounced, stops) {
  if (sent < 20) return "";
  // owner 2026-11-04: a wrong address or missing domain is not a failure; it never brakes or pauses outreach
  if (stops / sent > 0.03) return `brake: ${stops} stop replies in ${sent} sends this week (over 3%)`;
  return "";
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
  // A failed or partial run must never leave an earlier check looking fresh.
  c.imapOkAt = "";
  await setSetting(env, "imap_ok_at", "");
  const { results } = await env.DB.prepare("SELECT id, email, first_at, status FROM leads WHERE status IN ('contacted','followed','nudged') AND email != '' AND first_at >= ? ORDER BY first_at DESC LIMIT 41")
    .bind(new Date(now - 30 * DAY).toISOString()).all();
  // This legacy check is bounded and cannot certify complete mailbox/backfill coverage.
  // Record partial progress separately; never authorize follow-ups with a false freshness stamp.
  const stamp = async () => { await setSetting(env, "imap_partial_at", new Date(now).toISOString()); };
  if (!results || !results.length) return { checked: 0, replied: 0, bounced: 0 };
  if (results.length > 40) throw new Error("inbox check has more leads than the safe coverage limit; follow-ups remain blocked");
  const boxes = c.boxes && c.boxes.length ? c.boxes : [{ user: c.gmailUser, pass: c.gmailPass }];
  const replied = [], stopped = [], bounced = [], quiet = [];
  for (let i = 0; i < boxes.length; i++) {
    const mine = results.filter((l) => boxIndex(l.email, boxes.length) === i);
    if (!mine.length) continue;
    const imap = await open({ host: env.IMAP_HOST || "imap.gmail.com", user: boxes[i].user, pass: boxes[i].pass });
    try {
      await imap.examine("INBOX");
      const oldest = mine.reduce((m, l) => Math.min(m, Date.parse(l.first_at)), now);
      const since = imapDate(new Date(oldest - DAY));
      for (const l of mine) {
        const uids = await imap.uidSearch(`SINCE ${since} FROM "${l.email.replace(/"/g, "")}"`);
        if (!uids.length) continue;
        if (uids.length > 50) throw new Error("too many matching direct messages for complete bounded check");
        const messages = await imap.fetchText(uids, 6000);
        if (new Set(messages.map((m) => m.uid)).size !== new Set(uids).size || uids.some((uid) => !messages.some((m) => m.uid === uid)))
          throw new Error("incomplete direct-message fetch");
        const matches = messages.map((msg) => {
          const text = decodeBody(msg.text);
          return { kind: classifyInbound({ from: l.email, text }).kind, words: ownWords(text) };
        });
        // A later ordinary reply or auto-reply must not hide an earlier stop.
        const match = matches.find((m) => m.kind === "stop") || matches.find((m) => m.kind === "bounce")
          || matches.find((m) => m.kind === "soft" || m.kind === "gone") || matches.find((m) => m.kind !== "auto");
        if (!match) continue;
        if (match.kind === "soft" || match.kind === "gone") { quiet.push(l); continue; }
        (match.kind === "stop" ? stopped : match.kind === "bounce" ? bounced : replied).push({ ...l, words: match.words });
      }
      const bUids = await imap.uidSearch(`SINCE ${since} OR FROM "mailer-daemon" FROM "postmaster"`);
      if (bUids.length > 100) throw new Error("too many delivery reports for complete bounded check");
      if (bUids.length) {
        const fetched = await imap.fetchText(bUids);
        if (new Set(fetched.map((m) => m.uid)).size !== new Set(bUids).size || bUids.some((uid) => !fetched.some((m) => m.uid === uid)))
          throw new Error("incomplete delivery-report fetch");
        const reports = fetched.map((m) => { const t = decodeBody(m.text); return { t: t.toLowerCase(), kind: classifyInbound({ from: "mailer-daemon@report", text: t }).kind }; });
        const seen = (l) => [replied, stopped, bounced, quiet].some((a) => a.some((r) => r.id === l.id));
        for (const l of mine) {
          if (seen(l)) continue;
          const hit = reports.find((r) => r.t.includes(l.email.toLowerCase()));
          if (hit) (hit.kind === "bounce" ? bounced : quiet).push(l);   // only a rejected address counts as a bounce
        }
      }
    } finally { await imap.logout(); }
  }
  for (const l of replied) {
    // T1 had no links: a real reply to it is owed the links (sendNext picks status 'reply_link' first, same thread)
    const owed = l.status === "contacted" && l.words;
    await env.DB.prepare("UPDATE leads SET status=?, replied_at=?, note=?, updated_at=? WHERE id=?").bind(owed ? "reply_link" : "replied", nowIso(), String(l.words || "").slice(0, 300), nowIso(), l.id).run();
    await logEvent(env, "reply", `${l.email} replied${owed ? " (the links go back automatically, in-thread)" : ""}. Over to you: answer it from Gmail.`);
  }
  for (const l of stopped) {
    await env.DB.prepare("UPDATE leads SET status='unsubscribed', replied_at=?, updated_at=? WHERE id=?").bind(nowIso(), nowIso(), l.id).run();
    await env.DB.prepare("INSERT OR IGNORE INTO suppress (target, reason, at) VALUES (?, 'reply-stop', ?)").bind(l.email.toLowerCase(), nowIso()).run();
    await logEvent(env, "stop", `${l.email} asked not to be contacted again.`);
  }
  for (const l of quiet) {
    // not a stop and not a bounce: the sequence ends quietly and nothing counts toward the brake
    await env.DB.prepare("UPDATE leads SET status='undeliverable', updated_at=? WHERE id=?").bind(nowIso(), l.id).run();
    await env.DB.prepare("INSERT OR IGNORE INTO suppress (target, reason, at) VALUES (?, 'undeliverable', ?)").bind(l.email.toLowerCase(), nowIso()).run();
  }
  for (const l of bounced) {
    await env.DB.prepare("UPDATE leads SET status='bounced', updated_at=? WHERE id=?").bind(nowIso(), l.id).run();
    await env.DB.prepare("INSERT OR IGNORE INTO suppress (target, reason, at) VALUES (?, 'bounced', ?)").bind(l.email.toLowerCase(), nowIso()).run();
  }
  // Record partial progress only after all status/suppression writes have succeeded.
  await stamp();
  return { checked: results.length, replied: replied.length, stopped: stopped.length, bounced: bounced.length, undeliverable: quiet.length };
}

// ---------------------------------------------------------------- 4. send (one per box per tick)
async function sentCounts(env, now) {
  const r = await env.DB.prepare("SELECT SUM(CASE WHEN sent_at >= ? AND kind IN ('first','follow','nudge') THEN 1 ELSE 0 END) AS day, SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS hour FROM outbox WHERE status='sent'")
    .bind(`${today(new Date(now))}T00:00:00`, new Date(now - 3600e3).toISOString()).first();
  return { day: Number(r && r.day || 0), hour: Number(r && r.hour || 0) };
}
async function suppressed(env, email) {
  const e = String(email).toLowerCase();
  const r = await env.DB.prepare("SELECT target FROM suppress WHERE target IN (?, ?) LIMIT 1").bind(e, `@${e.split("@")[1]}`).first();
  return !!r;
}
async function weekBrake(env, now) {
  const since = new Date(now - 7 * DAY).toISOString();
  const r = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM outbox WHERE status='sent' AND kind IN ('first','follow','nudge') AND sent_at >= ?) AS sent,
    (SELECT COUNT(*) FROM suppress WHERE reason='bounced' AND at >= ?) AS bounced, (SELECT COUNT(*) FROM suppress WHERE reason IN ('reply-stop','unsubscribed') AND at >= ?) AS stops`).bind(since, since, since).first();
  return brakeReason(Number(r && r.sent || 0), Number(r && r.bounced || 0), Number(r && r.stops || 0));
}

/** The next message owed on one box: a link reply, then T2 (day 7), then T3 (day 14), then the best fresh T1. */
export async function nextMessage(env, c, now = Date.now(), box = 0) {
  const n = Math.max(1, (c.boxes || []).length);
  const mine = (rows) => (rows || []).find((l) => boxIndex(l.email, n) === box) || null;
  const pick = async (sql, ...b) => mine((await env.DB.prepare(sql).bind(...b).all()).results);
  const link = await pick("SELECT * FROM leads WHERE status='reply_link' AND NOT EXISTS (SELECT 1 FROM history_reply_holds h WHERE h.email=lower(leads.email) AND h.kind='historical_reply') ORDER BY replied_at LIMIT 20");
  if (link) return { kind: "link", lead: link };
  // T2/T3 only go out if the inbox was checked for a reply in the last 2 hours
  const inboxFresh = c.imapOkAt && now - Date.parse(c.imapOkAt) < 2 * 3600e3;
  if (inboxFresh) {
    const due = new Date(now - c.followDays * DAY).toISOString();
    const t2 = await pick("SELECT * FROM leads WHERE status='contacted' AND follow_at IS NULL AND first_at <= ? AND NOT EXISTS (SELECT 1 FROM history_reply_holds h WHERE h.email=lower(leads.email)) ORDER BY first_at LIMIT 20", due);
    if (t2) return { kind: "follow", lead: t2 };
    const t3 = await pick("SELECT * FROM leads WHERE status='followed' AND follow_at <= ? AND NOT EXISTS (SELECT 1 FROM history_reply_holds h WHERE h.email=lower(leads.email)) ORDER BY follow_at LIMIT 20", due);
    if (t3) return { kind: "nudge", lead: t3 };
  }
  if (await weekBrake(env, now)) return null;
  const fresh = await pick("SELECT * FROM leads WHERE status='ready' AND posted_at >= ? AND NOT EXISTS (SELECT 1 FROM history_reply_holds h WHERE h.email=lower(leads.email)) ORDER BY priority DESC, posted_at DESC LIMIT 20", new Date(now - c.freshDays * DAY).toISOString());
  return fresh ? { kind: "first", lead: fresh } : null;
}

export async function sendNext(env, c, { now = Date.now(), smtpOpen = (o) => SmtpSession.open(o), box = 0 } = {}) {
  const b = blockers(c);
  if (b.length) return { sent: false, why: `waiting for: ${b.join("; ")}` };
  if (!inWindow(c, new Date(now))) return { sent: false, why: "outside the sending window" };
  const coordinator = coordinationClient(env);
  if (!coordinator) return { sent: false, why: "mail coordination unavailable" };
  if (!(await flushSuppressions(env.DB, coordinator))) return { sent: false, why: "suppression synchronization pending" };
  const boxes = c.boxes && c.boxes.length ? c.boxes : [{ user: c.gmailUser, pass: c.gmailPass }];
  const from = boxes[box];
  if (!from) return { sent: false, why: "no such box" };
  const k = await sentCounts(env, now);
  const hourly = c.hourly * boxes.length;
  if (k.hour >= hourly) return { sent: false, why: `hourly cap reached (${k.hour}/${hourly})` };
  let nm;
  try { nm = await nextMessage(env, c, now, box); }
  catch { return { sent:false, why:"history hold state unavailable" }; }
  if (!nm) return { sent: false, why: "nothing owed" };
  const { lead, kind } = nm;
  try { if (await hasHistoryHold(env.DB,lead.email,kind)) return {sent:false,why:"historical reply requires review"}; }
  catch { return {sent:false,why:"history hold state unavailable"}; }
  if (kind !== "link" && k.day >= c.daily) return { sent: false, why: `daily cap reached (${k.day}/${c.daily})` };
  if (await suppressed(env, lead.email)) {
    await env.DB.prepare("UPDATE leads SET status='unsubscribed', updated_at=? WHERE id=?").bind(nowIso(), lead.id).run();
    return { sent: false, why: "suppressed" };
  }
  const findings = JSON.parse(lead.findings || "[]");
  const unsub = `${c.site}/u?e=${encodeURIComponent(lead.email)}&t=${await unsubToken(env, lead.email)}`;
  const msg = (kind === "first" ? firstTouch : kind === "follow" ? followUp : kind === "nudge" ? nudge : linkReply)(lead, findings, env);
  const text = withPostal(msg.text, c.postal);
  const msgId = `<${crypto.randomUUID()}@coldread-store.pages.dev>`;
  const threaded = kind !== "first" && lead.first_msgid;
  const mime = buildMime({
    from: from.user, fromName: `${c.fromName}, Coldread`, to: lead.email, subject: msg.subject, text,
    messageId: msgId, ...(kind === "link" ? {} : { listUnsubscribe: unsub, listUnsubscribeMailto: from.user }),
  }).replace("MIME-Version: 1.0", threaded ? `In-Reply-To: ${lead.first_msgid}\r\nReferences: ${lead.first_msgid}\r\nMIME-Version: 1.0` : "MIME-Version: 1.0");
  const attempt = crypto.randomUUID();
  if (!(await coordinator("reserve", { request_id: attempt, mailbox: from.user, recipient: lead.email,
        mail_class: kind === "link" ? "transactional" : "cold" })))
    return { sent: false, why: "coordination denied" };
  // Claim without changing any queued lead on a denied reserve. A crash leaves the lead
  // in 'sending' for human reconciliation; it is never automatically reclaimed.
  const claim = await env.DB.prepare("UPDATE leads SET status='sending' WHERE id=? AND status=?").bind(lead.id,lead.status).run();
  if (!Number(claim.meta?.changes || 0)) return { sent: false, why: "lead already claimed" };
  if (await suppressed(env, lead.email)) {
    await env.DB.prepare("UPDATE leads SET status='unsubscribed', updated_at=? WHERE id=? AND status='sending'").bind(nowIso(),lead.id).run();
    return { sent: false, why: "suppressed" };
  }
  if (!(await coordinator("consume", { request_id: attempt }))) {
    await env.DB.prepare("UPDATE leads SET status=? WHERE id=? AND status='sending'").bind(lead.status,lead.id).run();
    return { sent: false, why: "coordination denied" };
  }
  // The lead or the local suppression outbox may have changed while consume was in flight.
  // This narrows, but cannot eliminate, the race between the final check and SMTP.
  try {
    const current = await env.DB.prepare("SELECT status FROM leads WHERE id=?").bind(lead.id).first();
    const latest = config(env, await getSettings(env));
    if (current?.status !== "sending" || blockers(latest).length || await suppressed(env, lead.email) || await hasPendingSuppressions(env.DB) || await hasHistoryHold(env.DB,lead.email,kind)) {
      // Restore only our own claim; never overwrite a concurrently recorded stop.
      if (await suppressed(env, lead.email))
        await env.DB.prepare("UPDATE leads SET status='unsubscribed', updated_at=? WHERE id=? AND status='sending'").bind(nowIso(),lead.id).run();
      else
        await env.DB.prepare("UPDATE leads SET status=? WHERE id=? AND status='sending'").bind(lead.status,lead.id).run();
      return { sent:false, why:"local safety state changed" };
    }
  } catch { return { sent:false, why:"local safety state unavailable" }; }
  let status = "sent";
  let error = "";
  let recipientFailure = false;
  try {
    const s = await smtpOpen({ host: env.SMTP_HOST || "smtp.gmail.com", port: 465, user: from.user, pass: from.pass, helo: "coldread-store.pages.dev" });
    try { await s.send(from.user, lead.email, mime); } finally { try { await s.quit(); } catch { /* teardown cannot undo a DATA response */ } }
  } catch (e) {
    error = String(e && e.message || e).slice(0, 300);
    recipientFailure = e instanceof SmtpError && e.failure === "recipient";
    status = recipientFailure ? "failed" : "uncertain";
    if (e && e.failure === "auth") await setSetting(env, "mail_paused", `Gmail refused the app password for ${from.user}. Paste a fresh one in Settings.`);
    else if (e && e.failure === "policy") await setSetting(env, "mail_paused", `Gmail limit or policy refusal on ${from.user} at ${nowIso()}. Resume in Settings after a few hours.`);
  }
  await env.DB.prepare("INSERT INTO outbox (lead_id, kind, to_email, subject, body, status, error, message_id, created_at, sent_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(lead.id, kind, lead.email, msg.subject, text, status, error, msgId, nowIso(), status === "sent" ? new Date(now).toISOString() : null).run();
  if (status === "sent") {
    const t = new Date(now).toISOString();
    if (kind === "first") await env.DB.prepare("UPDATE leads SET status='contacted', first_at=?, first_msgid=?, updated_at=? WHERE id=? AND status='sending'").bind(t, msgId, nowIso(), lead.id).run();
    else if (kind === "follow") await env.DB.prepare("UPDATE leads SET status='followed', follow_at=?, updated_at=? WHERE id=? AND status='sending'").bind(t, nowIso(), lead.id).run();
    else if (kind === "nudge") await env.DB.prepare("UPDATE leads SET status='nudged', updated_at=? WHERE id=? AND status='sending'").bind(nowIso(), lead.id).run();
    else await env.DB.prepare("UPDATE leads SET status='replied', updated_at=? WHERE id=? AND status='sending'").bind(nowIso(), lead.id).run();
  } else if (recipientFailure) {
    // Even a temporary/full-mailbox refusal stops this sequence. Both kinds are
    // durable local suppressions and enter the cross-venture sync outbox.
    const soft = /\b(5\.2\.2|4\.\d\.\d+)\b|mailbox (is )?full|over (the )?quota|quota exceeded|insufficient (storage|space)|temporar/i.test(error);
    const reason = soft ? "undeliverable" : "bounced";
    await env.DB.prepare("INSERT OR IGNORE INTO suppress (target, reason, at) VALUES (?, ?, ?)").bind(lead.email.toLowerCase(),reason,nowIso()).run();
    await env.DB.prepare("UPDATE leads SET status=?, updated_at=? WHERE id=? AND status='sending'").bind(reason, nowIso(), lead.id).run();
  } else {
    // Never automatically resend an ambiguous transport or post-DATA failure.
    await env.DB.prepare("UPDATE leads SET status='uncertain', updated_at=? WHERE id=? AND status='sending'").bind(nowIso(), lead.id).run();
  }
  return { sent: status === "sent", kind, to: lead.email, from: from.user, error };
}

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
  // Explicitly enabled partial backfill can run while sales remains paused. It
  // never marks IMAP freshness and never creates or sends a message.
  if (env.IMAP_HISTORY_ENABLED === "true" && c.boxes.length) {
    const folders=["INBOX",env.IMAP_SPAM_FOLDER||"[Gmail]/Spam"];
    const tasks=c.boxes.flatMap(box=>folders.map(folder=>({box,folder})));
    const task=tasks[Math.floor(now/600000)%tasks.length];
    try { report.history=await scanHistoryFolder(env,task.box,task.folder,{open:imapOpen,ownAddresses:c.boxes.map(b=>b.user)}); }
    catch { report.history={error:"partial mailbox scan failed"}; }
  }
  const ready = !blockers(c).length;
  if (ready && (force || inWindow(c, d))) {
    const hourKey = d.toISOString().slice(0, 13);
    if (force || s.imap_hour !== hourKey) {
      try { report.replies = await checkReplies(env, c, { open: imapOpen, now }); }
      catch (e) { report.replies = { error: e.message }; await logEvent(env, "error", `reply check: ${e.message}`); }
      await setSetting(env, "imap_hour", hourKey);
    }
    // gentle jitter: about 6 in 10 ticks per box, so sends land at human, uneven times; each box sends its own leads
    const nb = Math.max(1, c.boxes.length);
    for (let box = 0; box < nb; box++) {
      if (!(force || Math.random() < 0.6)) continue;
      const r = await sendNext(env, c, { now, smtpOpen, box });
      if (!report.send || r.sent) report.send = r;
      if (r.sent) await logEvent(env, "sent", `${r.kind} to ${r.to} from ${r.from}`);
      if (!r.sent && /cap reached|waiting for|paused/.test(r.why || "")) break;
    }
  } else report.send = { sent: false, why: ready ? "outside the sending window" : `waiting for: ${blockers(c).join("; ")}` };
  return report;
}

/** Leads without a published email: drafts for you to paste into a contact form or LinkedIn. */
export async function manualDrafts(env, limit = 10) {
  const { results } = await env.DB.prepare("SELECT * FROM leads WHERE status='manual' ORDER BY priority DESC, posted_at DESC LIMIT ?").bind(limit).all();
  return (results || []).map((l) => ({ lead: l, draft: manualDraft(l, JSON.parse(l.findings || "[]"), env) }));
}
