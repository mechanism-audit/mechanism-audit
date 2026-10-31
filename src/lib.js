// Shared helpers: responses, escaping, HMAC tokens, AES-GCM for settings kept in D1, clock.
const enc = new TextEncoder();
const dec = new TextDecoder();

export const nowIso = () => new Date().toISOString();
export const today = (d = new Date()) => d.toISOString().slice(0, 10);

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const SEC = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "DENY" };

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SEC, ...extra } });
}
export function html(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CSP, "Cache-Control": "no-store", ...SEC, ...extra } });
}
export function text(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...SEC, ...extra } });
}
export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
export const isEmail = (s) => /^[^@\s<>"(),;:]+@[^@\s<>"(),;:]+\.[a-z]{2,}$/i.test(String(s || ""));

export function b64u(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(t + "===".slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
}

export async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(String(msg))));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function safeEqual(a, b) {
  const [x, y] = await Promise.all([hmacHex("cmp", String(a || "")), hmacHex("cmp", String(b || ""))]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0 && String(a || "").length > 0;
}

/** Unsubscribe token: stable per address, unforgeable without SIGNING_KEY. */
export const unsubToken = async (env, email) => (await hmacHex(env.SIGNING_KEY, `unsub:${String(email).toLowerCase()}`)).slice(0, 32);

async function aesKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`settings:${env.SIGNING_KEY}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function seal(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), enc.encode(String(plain))));
  return `v1.${b64u(iv)}.${b64u(ct)}`;
}
export async function unseal(env, sealed) {
  const m = String(sealed || "").match(/^v1\.([\w-]+)\.([\w-]+)$/);
  if (!m) return "";
  try { return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(m[1]) }, await aesKey(env), unb64u(m[2]))); }
  catch { return ""; }
}

// ---------------------------------------------------------------- admin session (password only, signed cookie)
const COOKIE = "jl_admin";
export async function makeSession(env) {
  const exp = Date.now() + 12 * 3600e3;
  return `${exp}.${(await hmacHex(env.SIGNING_KEY, `admin:${exp}`)).slice(0, 40)}`;
}
export async function isAdmin(env, req) {
  const c = (req.headers.get("Cookie") || "").split(/;\s*/).find((x) => x.startsWith(`${COOKIE}=`));
  if (!c || !env.SIGNING_KEY) return false;
  const [exp, sig] = c.slice(COOKIE.length + 1).split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return safeEqual(sig, (await hmacHex(env.SIGNING_KEY, `admin:${exp}`)).slice(0, 40));
}
export const sessionCookie = (v, maxAge = 43200) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

// ---------------------------------------------------------------- settings in D1 (secret ones sealed)
export const SECRET_KEYS = new Set(["gmail_pass"]);
export async function getSettings(env) {
  const { results } = await env.DB.prepare("SELECT k, v FROM settings").all();
  const out = {};
  for (const r of results || []) out[r.k] = SECRET_KEYS.has(r.k) ? await unseal(env, r.v) : r.v;
  return out;
}
export async function setSetting(env, k, v) {
  const val = SECRET_KEYS.has(k) && v ? await seal(env, v) : String(v == null ? "" : v);
  await env.DB.prepare("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, val).run();
}
export async function logEvent(env, kind, detail) {
  await env.DB.prepare("INSERT INTO events (at, kind, detail) VALUES (?, ?, ?)").bind(nowIso(), kind, clip(detail, 500)).run();
}
