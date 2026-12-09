// Minimal read-only IMAP4rev1 client (RFC 3501) over IMAPS 993, ported from AttestOS worker/src/mail/imap.ts.
// EXAMINE (read-only) + UID SEARCH + UID FETCH with BODY.PEEK: never marks mail as read, so the inbox still
// shows replies as new for the owner.
import { openTls } from "./smtp.js";

const dec = new TextDecoder();
export class ImapError extends Error {
  constructor(failure, msg) { super(msg); this.failure = failure; }
}
export const quote = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export async function readResponse(c) {
  let line = "";
  const literals = [];
  for (;;) {
    const part = dec.decode(await c.readLine());
    line += part;
    const m = part.match(/\{(\d+)\}$/);
    if (!m) return { line, literals };
    const n = Number(m[1]);
    if (n > 2_000_000) throw new ImapError("protocol", "literal too large");
    literals.push(await c.readBytes(n));
    line = `${line.slice(0, line.length - m[0].length)}\u0000${literals.length - 1}\u0000`;
  }
}

export class ImapSession {
  constructor(c) { this.c = c; this.n = 0; }
  static async open(o) {
    let c;
    try { c = await openTls(o.host || "imap.gmail.com", o.port || 993, o.timeoutMs || 15000); }
    catch (e) { throw new ImapError("connection", e && e.message || String(e)); }
    const s = new ImapSession(c);
    try {
      const g = await readResponse(c);
      if (!/^\* (OK|PREAUTH)/i.test(g.line)) throw new ImapError("protocol", `greeting: ${g.line.slice(0, 120)}`);
      await s.login(o.user, o.pass);
      return s;
    } catch (e) {
      await c.close();
      throw e instanceof ImapError ? e : new ImapError("connection", e && e.message || String(e));
    }
  }
  static over(c) { return new ImapSession(c); }
  async cmd(command) {
    const tag = `t${++this.n}`;
    await this.c.write(`${tag} ${command}\r\n`);
    const untagged = [];
    for (;;) {
      const r = await readResponse(this.c);
      if (r.line.startsWith(`${tag} `)) {
        const m = r.line.slice(tag.length + 1).match(/^(OK|NO|BAD)\s?(.*)$/i);
        return { untagged, status: (m ? m[1] : "BAD").toUpperCase(), text: m ? m[2] : r.line };
      }
      if (r.line.startsWith("+")) continue;
      untagged.push(r);
    }
  }
  async login(user, pass) {
    const r = await this.cmd(`LOGIN ${quote(user)} ${quote(pass)}`);
    if (r.status !== "OK") throw new ImapError(/AUTHENTICATIONFAILED|invalid|incorrect|password|credentials/i.test(r.text) || r.status === "NO" ? "auth" : "protocol", `LOGIN ${r.status}: ${r.text.slice(0, 160)}`);
  }
  async examine(mailbox) {
    const r = await this.cmd(`EXAMINE ${quote(mailbox)}`);
    if (r.status !== "OK") throw new ImapError("protocol", `EXAMINE ${mailbox}: ${r.text.slice(0, 160)}`);
    const all = r.untagged.map(x => x.line).join("\n") + "\n" + r.text;
    const number = re => Number(all.match(re)?.[1] || 0);
    return { uidValidity:number(/UIDVALIDITY (\d+)/i), uidNext:number(/UIDNEXT (\d+)/i), exists:number(/\* (\d+) EXISTS/i) };
  }
  async uidSearch(criteria) {
    const r = await this.cmd(`UID SEARCH ${criteria}`);
    if (r.status !== "OK") throw new ImapError("protocol", `SEARCH: ${r.text.slice(0, 160)}`);
    const rows = r.untagged.filter(u => /^\* SEARCH(?:\s|$)/i.test(u.line));
    if (rows.length !== 1) throw new ImapError("protocol", "invalid SEARCH response");
    const raw = rows[0].line.replace(/^\* SEARCH/i, "").trim();
    if (!raw) return [];
    const parts = raw.split(/\s+/);
    if (parts.some(x => !/^[1-9]\d*$/.test(x) || !Number.isSafeInteger(Number(x)))) throw new ImapError("protocol", "invalid SEARCH UID");
    const ids = parts.map(Number);
    if (new Set(ids).size !== ids.length) throw new ImapError("protocol", "duplicate SEARCH UID");
    return ids;
  }
  /** Header and bounded body, used by the partial historical scanner. */
  async fetchHistory(uids, bytes=16000) {
    if (!uids.length) return [];
    const fields="FROM SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES AUTO-SUBMITTED PRECEDENCE CONTENT-TYPE CONTENT-TRANSFER-ENCODING X-FAILED-RECIPIENTS RETURN-PATH";
    const r=await this.cmd(`UID FETCH ${uids.join(",")} (UID BODY.PEEK[HEADER.FIELDS (${fields})] BODY.PEEK[TEXT]<0.${bytes}>)`);
    if(r.status!=="OK")throw new ImapError("protocol", "history FETCH failed");
    return r.untagged.filter(u=>/^\* \d+ FETCH/i.test(u.line)).map(u=>{
      const uid=Number(u.line.match(/\bUID (\d+)/i)?.[1] || 0);let header=null,text=null;
      for(const m of u.line.matchAll(/BODY\[(HEADER[^\]]*|TEXT)\](?:<\d+>)?\s+(?:\u0000(\d+)\u0000|"((?:[^"\\]|\\.)*)")/gi)) {
        const raw=m[2]!==undefined ? u.literals[Number(m[2])] : new TextEncoder().encode(m[3] ?? "");
        if(!raw)throw new ImapError("protocol", "missing FETCH literal");
        if(/^HEADER/i.test(m[1]))header=dec.decode(raw);else text=dec.decode(raw);
      }
      return {uid,header,text};
    });
  }
  /** First `bytes` of each message's text (bounce reports name the failed address near the top). */
  async fetchText(uids, bytes = 3000) {
    if (!uids.length) return [];
    const r = await this.cmd(`UID FETCH ${uids.join(",")} (UID BODY.PEEK[TEXT]<0.${bytes}>)`);
    if (r.status !== "OK") throw new ImapError("protocol", `FETCH: ${r.text.slice(0, 160)}`);
    return r.untagged.filter((u) => /^\* \d+ FETCH/i.test(u.line)).map((u) => {
      const uid = Number((u.line.match(/\bUID (\d+)/i) || [])[1] || 0);
      const lit = u.line.match(/\u0000(\d+)\u0000/);
      const q = u.line.match(/BODY\[TEXT\](?:<\d+>)?\s+"((?:[^"\\]|\\.)*)"/i);
      return { uid, text: lit ? dec.decode(u.literals[Number(lit[1])]) : (q ? q[1] : "") };
    });
  }
  async logout() {
    try { await this.cmd("LOGOUT"); } catch { /* server closes */ }
    await this.c.close();
  }
}

/** IMAP SEARCH date: 05-Nov-2026 */
export function imapDate(d) {
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getUTCDate()).padStart(2, "0")}-${m[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}
