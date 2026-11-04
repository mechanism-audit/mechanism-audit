// Jacaranda Labs · Mechanism Audit desk (Cloudflare Worker + D1).
// Public:  /  /mechanism-audit  /self-check  /u (unsubscribe, GET or one-click POST)  /health  /robots.txt
// Owner:   /admin  (password only, signed cookie)
// Cron:    every 10 minutes -> engine.tick()
import { html, json, text, esc, isEmail, safeEqual, makeSession, isAdmin, sessionCookie, getSettings, setSetting, logEvent, unsubToken, nowIso } from "./lib.js";
import { offerPage, selfCheckPage, unsubPage, loginPage, consolePage } from "./pages.js";
import { tick, config, blockers, manualDrafts } from "./engine.js";
import { SmtpSession, buildMime } from "./smtp.js";

export const VERSION = "1.0.0";
const redirect = (to, extra = {}) => new Response(null, { status: 303, headers: { Location: to, ...extra } });

async function form(req) {
  const ct = req.headers.get("content-type") || "";
  if (!/application\/x-www-form-urlencoded|multipart\/form-data/.test(ct)) return {};
  return Object.fromEntries((await req.formData()).entries());
}

/** Same-origin check for owner POSTs (SameSite=Strict cookie is the first line; this is the second). */
const sameOrigin = (req) => { const o = req.headers.get("Origin"); return !o || o === new URL(req.url).origin; };

async function unsubscribe(env, url) {
  const e = String(url.searchParams.get("e") || "").toLowerCase();
  const t = url.searchParams.get("t") || "";
  if (!isEmail(e) || !(await safeEqual(t, await unsubToken(env, e)))) return false;
  await env.DB.prepare("INSERT OR IGNORE INTO suppress (target, reason, at) VALUES (?, 'unsubscribed', ?)").bind(e, nowIso()).run();
  await env.DB.prepare("UPDATE leads SET status='unsubscribed', updated_at=? WHERE lower(email)=? AND status NOT IN ('replied')").bind(nowIso(), e).run();
  await logEvent(env, "unsubscribe", e);
  return true;
}

async function consoleData(env) {
  const s = await getSettings(env);
  const c = config(env, s);
  const [byStatus, leads, outbox, events, sent, drafts] = await Promise.all([
    env.DB.prepare("SELECT status, COUNT(*) AS n FROM leads GROUP BY status ORDER BY n DESC").all(),
    env.DB.prepare("SELECT * FROM leads ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 60").all(),
    env.DB.prepare("SELECT * FROM outbox ORDER BY id DESC LIMIT 30").all(),
    env.DB.prepare("SELECT * FROM events ORDER BY id DESC LIMIT 30").all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE status='sent' AND kind IN ('first','follow') AND sent_at >= ?").bind(`${new Date().toISOString().slice(0, 10)}T00:00:00`).first(),
    manualDrafts(env, 10),
  ]);
  return {
    s: { ...s, gmail_pass: s.gmail_pass ? "saved" : "" }, c, blockers: blockers(c),
    byStatus: Object.fromEntries((byStatus.results || []).map((r) => [r.status, r.n])),
    leads: leads.results || [], outbox: outbox.results || [], events: events.results || [], sent: { day: Number(sent && sent.n || 0) }, drafts,
  };
}

async function admin(req, env, url, ctx) {
  const p = url.pathname;
  if (p === "/admin/login" && req.method === "POST") {
    const f = await form(req);
    if (!env.ADMIN_PASSWORD || !(await safeEqual(f.password || "", env.ADMIN_PASSWORD))) return html(loginPage("Wrong password."), 401);
    return redirect("/admin", { "Set-Cookie": sessionCookie(await makeSession(env)) });
  }
  if (!(await isAdmin(env, req))) return p === "/admin" && req.method === "GET" ? html(loginPage()) : redirect("/admin");
  if (req.method === "GET" && p === "/admin") return html(consolePage(await consoleData(env)));
  if (req.method === "GET" && p === "/admin/api/status") {
    const d = await consoleData(env);
    return json({ version: VERSION, lastTick: d.s.last_tick || "", blockers: d.blockers, byStatus: d.byStatus, sentToday: d.sent.day, drafts: d.drafts.length });
  }
  if (req.method !== "POST" || !sameOrigin(req)) return text("Not found", 404);
  const f = await form(req);
  if (p === "/admin/logout") return redirect("/admin", { "Set-Cookie": sessionCookie("", 0) });
  if (p === "/admin/settings") {
    for (const k of ["postal_address", "gmail_user"]) if (k in f) await setSetting(env, k, String(f[k]).trim().slice(0, 300));
    if (f.gmail_pass && String(f.gmail_pass).trim()) { await setSetting(env, "gmail_pass", String(f.gmail_pass).replace(/\s+/g, "")); await setSetting(env, "mail_paused", ""); }
    if ("daily_cap" in f) await setSetting(env, "daily_cap", String(Math.max(0, Math.min(60, Number(f.daily_cap) || 0))));
    await setSetting(env, "auto_outreach", f.auto_outreach === "on" ? "on" : "off");
    if (f.resume) await setSetting(env, "mail_paused", "");
    await logEvent(env, "settings", "saved from the console");
    return redirect("/admin");
  }
  if (p === "/admin/lead") {
    const to = String(f.to || "");
    if (!["done", "skipped", "replied"].includes(to)) return text("bad status", 400);
    await env.DB.prepare("UPDATE leads SET status=?, updated_at=?, replied_at=CASE WHEN ?='replied' THEN ? ELSE replied_at END WHERE id=?").bind(to, nowIso(), to, nowIso(), Number(f.id)).run();
    return redirect("/admin");
  }
  if (p === "/admin/run") {
    const r = await tick(env, { force: true });
    await logEvent(env, "manual tick", JSON.stringify(r).slice(0, 480));
    return redirect("/admin");
  }
  if (p === "/admin/test-mail") {
    const c = config(env, await getSettings(env));
    try {
      if (!c.gmailUser || !c.gmailPass) throw new Error("set the Gmail address and app password first");
      const s = await SmtpSession.open({ host: env.SMTP_HOST || "smtp.gmail.com", port: 465, user: c.gmailUser, pass: c.gmailPass, helo: "jacarandalabs.pages.dev" });
      try { await s.send(c.gmailUser, c.gmailUser, buildMime({ from: c.gmailUser, fromName: "Mechanism Audit desk", to: c.gmailUser, subject: "Test from the Mechanism Audit desk", text: "If you can read this, the desk can send from this box." })); } finally { await s.quit(); }
      await logEvent(env, "test mail", `sent to ${c.gmailUser}`);
    } catch (e) { await logEvent(env, "test mail", `failed: ${e.message}`); }
    return redirect("/admin");
  }
  return text("Not found", 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    const head = req.method === "HEAD";
    const out = async () => {
      if (p === "/" || p === "/mechanism-audit") return html(offerPage(env));
      if (p === "/self-check") return html(selfCheckPage());
      if (p === "/u") {
        if (req.method === "POST" || req.method === "GET") { const ok = await unsubscribe(env, url); return req.method === "POST" ? text(ok ? "unsubscribed" : "invalid", ok ? 200 : 400) : html(unsubPage(ok), ok ? 200 : 400); }
      }
      if (p === "/health") return json({ ok: true, service: "mechanism-audit", version: VERSION });
      if (p === "/robots.txt") return text("User-agent: *\nDisallow: /admin\nDisallow: /u\n");
      if (p === "/admin" || p.startsWith("/admin/")) return admin(req, env, url, ctx);
      return html(`<!doctype html><meta charset="utf-8"><title>Not found</title><p>Not found. <a href="/mechanism-audit">Mechanism Audit</a></p>`, 404);
    };
    const r = await out();
    return head ? new Response(null, { status: r.status, headers: r.headers }) : r;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env)
      .then((r) => setSetting(env, "last_tick", `${nowIso()} ${JSON.stringify({ scanned: Array.isArray(r.scan) ? r.scan.length : 0, hunt: !!r.hunt, send: r.send ? (r.send.sent ? "sent" : r.send.why) : "skipped this tick" })}`.slice(0, 400)))
      .catch((e) => logEvent(env, "error", `tick: ${e && e.message || e}`)));
  },
};
export { esc };
