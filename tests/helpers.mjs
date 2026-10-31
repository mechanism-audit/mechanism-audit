// Test doubles: D1 on node:sqlite, a fake web, fake SMTP and IMAP sessions.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())), raw: db };
}

export function env(extra = {}) {
  return { DB: d1(), SIGNING_KEY: "test-signing-key", ADMIN_PASSWORD: "pw-123", SITE_URL: "https://desk.example", AUTO_OUTREACH: "on", ...extra };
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
export function fakeImap({ repliedFrom = [], bounceText = "" } = {}) {
  const open = async () => ({
    async examine() {},
    async uidSearch(q) {
      if (/mailer-daemon/i.test(q)) return bounceText ? [99] : [];
      const m = q.match(/FROM "([^"]+)"/);
      return m && repliedFrom.includes(m[1]) ? [7] : [];
    },
    async fetchText() { return [{ uid: 99, text: bounceText }]; },
    async logout() {},
  });
  return open;
}

export const decodeBody = (mime) => {
  const b = mime.split("\r\n\r\n").slice(1).join("\r\n\r\n").replace(/\r\n/g, "");
  return Buffer.from(b, "base64").toString("utf8");
};

// A Tuesday inside the sending window (14:20 UTC)
export const TUESDAY = Date.parse("2026-11-03T14:20:00Z");
