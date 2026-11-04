import { mixedBody } from "./pdf.js";
// Jacaranda Labs mail wire: TLS sockets, SMTPS 465 and plain-text MIME.
// Ported from DeskOS worker/src/mail.js (the AttestOS pattern), unchanged except: readBytes() for IMAP literals,
// HELO name, and no lanes (this Worker has exactly one Gmail box).
// Workers' connect() blocks port 25 only; SMTPS 465 and IMAPS 993 work.

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };

// ---------------------------------------------------------------- wire
export class WireError extends Error {
  constructor(msg, kind = "closed") { super(msg); this.kind = kind; }
}

export function connFromStreams(readable, writable, timeoutMs = 15000, onClose) {
  const reader = readable.getReader();
  const writer = writable.getWriter();
  let buf = new Uint8Array(0);
  let done = false;
  const pull = async () => {
    if (done) throw new WireError("connection closed by server");
    let timer;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new WireError(`no response in ${timeoutMs / 1000}s`, "timeout")), timeoutMs); });
    try {
      const r = await Promise.race([reader.read(), timeout]);
      if (r.done) { done = true; throw new WireError("connection closed by server"); }
      const next = new Uint8Array(buf.length + r.value.length);
      next.set(buf); next.set(r.value, buf.length);
      buf = next;
    } finally { clearTimeout(timer); }
  };
  const conn = {
    async readLine() {
      for (;;) {
        for (let i = 0; i + 1 < buf.length; i++) {
          if (buf[i] === 13 && buf[i + 1] === 10) { const line = buf.slice(0, i); buf = buf.slice(i + 2); return line; }
        }
        if (buf.length > 1_000_000) throw new WireError("line too long");
        await pull();
      }
    },
    async readText() { return dec.decode(await conn.readLine()); },
    async readBytes(n) {
      while (buf.length < n) await pull();
      const out = buf.slice(0, n); buf = buf.slice(n); return out;
    },
    async write(data) { await writer.write(typeof data === "string" ? enc.encode(data) : data); },
    async close() {
      try { await writer.close(); } catch { /* already closed */ }
      try { reader.releaseLock(); } catch { /* ignore */ }
      if (onClose) await onClose().catch(() => {});
    },
  };
  return conn;
}

export async function openTls(hostname, port, timeoutMs = 15000) {
  const { connect } = await import("cloudflare:sockets");
  const sock = connect({ hostname, port }, { secureTransport: "on", allowHalfOpen: false });
  try {
    await Promise.race([sock.opened, new Promise((_, rej) => setTimeout(() => rej(new WireError(`connect to ${hostname}:${port} timed out`, "connect")), timeoutMs))]);
  } catch (er) {
    await sock.close().catch(() => {});
    throw er instanceof WireError ? er : new WireError(`connect to ${hostname}:${port} failed: ${er && er.message || er}`, "connect");
  }
  return connFromStreams(sock.readable, sock.writable, timeoutMs, () => sock.close());
}

// ---------------------------------------------------------------- smtp
// failure: auth (pause the box) | policy (cool down) | recipient (drop, suppress) | message | temporary | connection
export class SmtpError extends Error {
  constructor(failure, code, msg) { super(msg); this.failure = failure; this.code = code; }
  get permanent() { return this.failure === "recipient" || this.failure === "message"; }
}
const POLICY = /\b(limit|exceed|quota|too many|rate|lock|block|suspend|disabled|spam|abuse|reputation|policy|frozen|denied)\b/i;

export async function readReply(c) {
  const lines = [];
  for (;;) {
    const l = await c.readText();
    const m = l.match(/^(\d{3})([ -])(.*)$/);
    if (!m) { lines.push(l); continue; }
    lines.push(m[3]);
    if (m[2] === " ") return { code: Number(m[1]), lines };
  }
}

export function classify(stage, r) {
  const text = r.lines.join(" ").slice(0, 300);
  const msg = `SMTP ${stage} ${r.code}: ${text}`;
  if (stage === "auth" || r.code === 535 || r.code === 534 || r.code === 530) return new SmtpError(r.code === 454 ? "temporary" : "auth", r.code, msg);
  if (r.code >= 400 && r.code < 500) return new SmtpError(POLICY.test(text) ? "policy" : "temporary", r.code, msg);
  if (stage === "rcpt" && [550, 551, 553, 501, 511].includes(r.code) && !POLICY.test(text)) return new SmtpError("recipient", r.code, msg);
  if ((stage === "data" || stage === "body") && (r.code === 552 || r.code === 554) && !POLICY.test(text)) return new SmtpError("message", r.code, msg);
  return new SmtpError(POLICY.test(text) || stage === "mail" ? "policy" : "message", r.code, msg);
}

// RFC 5321 4.5.2 transparency; bare LF -> CRLF
export const dotStuff = (mime) => mime.replace(/\r?\n/g, "\r\n").split("\r\n").map((l) => (l.startsWith(".") ? `.${l}` : l)).join("\r\n");
const b64s = (s) => b64(enc.encode(s));

export class SmtpSession {
  constructor(c, caps) { this.c = c; this.caps = caps; }
  static async open(o) {
    let c;
    try { c = await openTls(o.host, o.port || 465, o.timeoutMs || 15000); }
    catch (er) { throw new SmtpError("connection", 0, er && er.message || String(er)); }
    try { return await SmtpSession.handshake(c, o); }
    catch (er) { await c.close(); throw er instanceof SmtpError ? er : new SmtpError("connection", 0, er && er.message || String(er)); }
  }
  static async handshake(c, o) {
    const g = await readReply(c);
    if (g.code !== 220) throw classify("greeting", g);
    await c.write(`EHLO ${o.helo || "jacarandalabs.local"}\r\n`);
    const e = await readReply(c);
    if (e.code !== 250) throw classify("ehlo", e);
    const caps = e.lines.slice(1).map((l) => l.toUpperCase());
    const auth = caps.find((l) => l.startsWith("AUTH")) || "AUTH PLAIN LOGIN";
    let r;
    if (/\bPLAIN\b/.test(auth)) {
      await c.write(`AUTH PLAIN ${b64s(`\0${o.user}\0${o.pass}`)}\r\n`);
      r = await readReply(c);
    } else {
      await c.write("AUTH LOGIN\r\n");
      r = await readReply(c);
      if (r.code === 334) { await c.write(`${b64s(o.user)}\r\n`); r = await readReply(c); }
      if (r.code === 334) { await c.write(`${b64s(o.pass)}\r\n`); r = await readReply(c); }
    }
    if (r.code !== 235) throw classify("auth", r);
    return new SmtpSession(c, caps);
  }
  async send(from, to, mime) {
    const step = async (cmd, stage, ok) => {
      await this.c.write(cmd);
      const r = await readReply(this.c);
      if (!ok.includes(r.code)) {
        // keep the session usable for the next message (no "503 bad sequence" after a refused one)
        if (["rcpt", "mail", "data", "body"].includes(stage)) { try { await this.c.write("RSET\r\n"); await readReply(this.c); } catch { /* dead; next send reconnects */ } }
        throw classify(stage, r);
      }
      return r;
    };
    await step(`MAIL FROM:<${from}>${this.caps.some((c) => c.startsWith("8BITMIME")) ? " BODY=8BITMIME" : ""}\r\n`, "mail", [250]);
    await step(`RCPT TO:<${to}>\r\n`, "rcpt", [250, 251]);
    await step("DATA\r\n", "data", [354]);
    const body = dotStuff(mime).replace(/(\r\n)*$/, "");
    const r = await step(`${body}\r\n.\r\n`, "body", [250]);
    return r.lines.join(" ").slice(0, 200);
  }
  async quit() {
    try { await this.c.write("QUIT\r\n"); await readReply(this.c); } catch { /* server may just hang up */ }
    await this.c.close();
  }
}

// ---------------------------------------------------------------- mime
const clean = (v) => String(v).replace(/[\r\n]+/g, " ").trim(); // header-injection guard
export function encodeHeaderWord(v) {
  const c = clean(v);
  if (/^[\x20-\x7e]*$/.test(c)) return c;
  const words = [];
  let chunk = [];
  for (const ch of c) {
    const bytes = enc.encode(ch);
    if (chunk.length + bytes.length > 45) { words.push(`=?UTF-8?B?${b64(new Uint8Array(chunk))}?=`); chunk = []; }
    chunk.push(...bytes);
  }
  if (chunk.length) words.push(`=?UTF-8?B?${b64(new Uint8Array(chunk))}?=`);
  return words.join("\r\n ");
}
export function formatAddress(email, name) {
  const e = clean(email);
  if (!/^[^@\s<>"]+@[^@\s<>"]+$/.test(e)) throw new Error(`Invalid email: ${e}`);
  if (!name) return e;
  const n = clean(name).replace(/["\\]/g, "").trim();
  if (!n) return e;
  const display = /^[\x20-\x7e]*$/.test(n) ? (/[()<>[\]:;@,.]/.test(n) ? `"${n}"` : n) : encodeHeaderWord(n);
  return `${display} <${e}>`;
}
const b64Body = (s) => b64(enc.encode(s)).replace(/.{1,76}/g, "$&\r\n").trimEnd();
export function buildMime(m) {
  // cold mail: RFC 8058 one-click + mailto unsubscribe

  const h = [
    `From: ${formatAddress(m.from, m.fromName)}`,
    `To: ${formatAddress(m.to)}`,
    `Subject: ${encodeHeaderWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  if (m.messageId) h.push(`Message-ID: ${clean(m.messageId)}`);
  if (m.replyTo) h.push(`Reply-To: ${formatAddress(m.replyTo)}`);
  if (m.listUnsubscribe || m.listUnsubscribeMailto) {
    const t = [m.listUnsubscribeMailto ? `<mailto:${clean(m.listUnsubscribeMailto)}?subject=unsubscribe>` : "", m.listUnsubscribe ? `<${clean(m.listUnsubscribe)}>` : ""].filter(Boolean);
    h.push(`List-Unsubscribe: ${t.join(", ")}`);
    if (m.listUnsubscribe) h.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }
  if (m.attachments && m.attachments.length) {
    // the day-7 brief (owner 2026-11-04): multipart/mixed, the plain text first
    const mb = mixedBody(m.text, m.attachments);
    h.push(`Content-Type: ${mb.contentType}`);
    return `${h.join("\r\n")}\r\n\r\n${mb.body}`;
  }
  h.push('Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64");
  return `${h.join("\r\n")}\r\n\r\n${b64Body(m.text)}\r\n`;
}

