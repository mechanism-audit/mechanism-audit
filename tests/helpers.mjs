// Test doubles: D1 on node:sqlite, a fake web, fake SMTP and IMAP sessions.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0001_coordination_suppression_outbox.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0002_history_reply_holds.sql", import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())), raw: db };
}

export function env(extra = {}) {
  return { MAIL_COORDINATOR_TEST: async () => true, DB: d1(), SIGNING_KEY: "test-signing-key", ADMIN_PASSWORD: "pw-123", SITE_URL: "https://desk.example", AUTO_OUTREACH: "on", OUTREACH_START: "2020-01-01", ...extra };
}

/** routes: { "https://x/path": {status, body, headers} | (init)=>Response } ; unknown URL -> 404 */
export function fakeWeb(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method || "GET" });
    let r = routes[u];
    if (typeof r === "function") r = r(init);
    if (!r) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    if (r instanceof Response) return r;
    const body = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    const res = new Response((init.method || "GET") === "HEAD" ? null : body, { status: r.status || 200, headers: { "content-type": r.type || (typeof r.body === "string" ? "text/html" : "application/json"), ...(r.headers || {}) } });
    Object.defineProperty(res, "url", { value: r.finalUrl || u });
    return res;
  };
  fn.calls = calls;
  return fn;
}

export function fakeSmtp() {
  const sent = [];
  const open = async (o) => ({ async send(from, to, mime) { sent.push({ from, to, mime, o }); return "250 OK"; }, async quit() {} });
  open.sent = sent;
  return open;
}

/** repliedFrom: addresses that "replied"; bounceText: text of a mailer-daemon message */
export function fakeImap({ repliedFrom = [], bounceText = "", texts = {} } = {}) {
  const opened = [];
  const open = async (o) => {
    opened.push(o.user);
    let last = "";
    return {
      async examine() {},
      async uidSearch(q) {
        if (/mailer-daemon/i.test(q)) { last = "bounce"; return bounceText ? [99] : []; }
        const m = q.match(/FROM "([^"]+)"/);
        last = m ? m[1] : "";
        return m && (repliedFrom.includes(m[1]) || m[1] in texts) ? [7] : [];
      },
      async fetchText(uids) { return uids.includes(99) ? [{ uid: 99, text: bounceText }] : [{ uid: 7, text: texts[last] ?? "Thanks, tell me more." }]; },
      async logout() {},
    };
  };
  open.opened = opened;
  return open;
}

export const decodeBody = (mime) => {
  const b = mime.split("\r\n\r\n").slice(1).join("\r\n\r\n").replace(/\r\n/g, "");
  return Buffer.from(b, "base64").toString("utf8");
};

// A Tuesday inside the sending window (14:20 UTC)
export const TUESDAY = Date.parse("2026-11-03T14:20:00Z");
