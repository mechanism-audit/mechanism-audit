// Jacaranda Labs · Mechanism Audit desk (Cloudflare Worker).
// Product site: / /mechanism-audit /self-check /health /robots.txt
// The lead-hunting/outreach engine (Hacker News hunt -> site scan -> cold
// email -> IMAP reply polling -> auto-replies, plus its owner console) was
// removed 2026-12-29. The audit offer and self-check pages are the product.
//
// Tenant pools wired 2026-12-29 (tenant-flows/04-coldread-flow.md; module in
// src/tenants.js): audit engagements claimed by payment via a NEW
// signature-verified POST /webhook/whop (fail-closed 503 until
// WHOP_WEBHOOK_SECRET is set as secret_text) or by the self-check demo form
// (POST /self-check/claim, idempotent per email|domain). Admin ops (pool
// provision/counts, claimed queue, mark delivered) sit behind ADMIN_TOKEN
// (secret_text; absent -> 503). This layer only moves D1 rows: it sends no
// mail and resurrects none of the removed engine surface (/admin, /admin/run,
// /admin/api/status, /u?… all stay 404).
import { html, json, text, esc } from "./lib.js";
import { offerPage, selfCheckPage, claimNotedPage } from "./pages.js";
import {
  poolCounts,
  provisionEngagements,
  claimEngagement,
  createClaimedEngagement,
  demoClaimRef,
  reapUnclaimedEngagements,
  handlePaidWebhook,
  sha256hex,
} from "./tenants.js";

export const VERSION = "1.1.0";

const iso = (ms) => new Date(ms).toISOString();
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const hostOf = (d) => String(d || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
const clampInt = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : dflt;
};

function tokenOk(got, want) {
  if (!got || !want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

// Returns a Response when the caller must be stopped, else null.
function adminGate(req, env) {
  if (!env.ADMIN_TOKEN) return json({ error: "admin_not_configured" }, 503);
  const got = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tokenOk(got, env.ADMIN_TOKEN)) return json({ error: "unauthorized" }, 401);
  return null;
}

async function demoClaim(req, env) {
  const ct = req.headers.get("content-type") || "";
  const viaForm = !ct.includes("application/json");
  const fail = (status, msg) =>
    viaForm
      ? html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not noted</title></head><body><p>${esc(msg)}</p><p><a href="/self-check">Back to the self-check</a></p></body>`, status)
      : json({ error: msg }, status);

  let email = "";
  let domain = "";
  let honeypot = "";
  if (viaForm) {
    const fd = await req.formData().catch(() => null);
    if (!fd) return fail(400, "bad request");
    email = String(fd.get("email") || "");
    domain = String(fd.get("domain") || "");
    honeypot = String(fd.get("company_site_url") || "");
  } else {
    let b;
    try {
      b = await req.json();
    } catch {
      return fail(400, "bad json");
    }
    email = String(b?.email || "");
    domain = String(b?.domain || "");
    honeypot = String(b?.company_site_url || b?.website || "");
  }
  // Honeypot filled = bot. Pretend success, store nothing.
  if (honeypot.trim()) return viaForm ? html(claimNotedPage()) : json({ ok: true, engagement_id: null });

  const cleanEmail = email.trim().toLowerCase();
  const cleanDomain = hostOf(domain);
  if (!EMAIL_RE.test(cleanEmail) || cleanEmail.length > 180) return fail(400, "valid email required");
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(cleanDomain) || cleanDomain.length > 253) return fail(400, "valid domain required");
  if (!env.DB) return fail(503, "not configured");

  // Per-IP/day soft cap (flow §2.4): 20 claims/day per IP hash; counter is
  // best-effort — a counter failure never blocks a lead.
  try {
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    const day = iso(Date.now()).slice(0, 10);
    const ipHash = (await sha256hex(ip + "|" + day)).slice(0, 16);
    const row = await env.DB.prepare("SELECT n FROM claim_attempts WHERE ip_hash = ? AND day = ?").bind(ipHash, day).first();
    if (Number(row?.n || 0) >= 20) return fail(429, "too many requests — try again tomorrow");
    await env.DB
      .prepare("INSERT INTO claim_attempts (ip_hash, day, n) VALUES (?, ?, 1) ON CONFLICT(ip_hash, day) DO UPDATE SET n = n + 1")
      .bind(ipHash, day)
      .run();
  } catch {
    /* best-effort */
  }

  try {
    const ref = await demoClaimRef(cleanEmail, cleanDomain);
    let claim = await claimEngagement(env.DB, { tier: "demo", claimRef: ref, email: cleanEmail, domain: cleanDomain });
    if (!claim.ok && claim.reason === "pool_empty") {
      claim = await createClaimedEngagement(env.DB, { tier: "demo", claimRef: ref, email: cleanEmail, domain: cleanDomain });
    }
    if (!claim.ok) return fail(500, "claim_failed");
    return viaForm
      ? html(claimNotedPage())
      : json({ ok: true, engagement_id: claim.engagement?.id || null, reused: Boolean(claim.reused) });
  } catch {
    return fail(500, "claim_failed");
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method;
    const head = method === "HEAD";
    const out = async () => {
      if (p === "/" || p === "/mechanism-audit") return html(offerPage(env));
      if (p === "/self-check") return html(selfCheckPage());
      if (p === "/health") return json({ ok: true, service: "mechanism-audit", version: VERSION });
      if (p === "/robots.txt") return text("User-agent: *\n");

      // --- tenant pools (flow 04) ---
      if (p === "/webhook/whop" && method === "POST") {
        const raw = await req.text();
        const r = await handlePaidWebhook(env.DB, { raw, headers: req.headers, env });
        return json(r.body, r.status);
      }
      if (p === "/self-check/claim" && method === "POST") return demoClaim(req, env);

      if (p === "/admin/tenant-pool/counts" && method === "GET") {
        const denied = adminGate(req, env);
        if (denied) return denied;
        if (!env.DB) return json({ error: "db_not_bound" }, 503);
        try {
          // Stale demo shells reap from the counts call (flow §8 manual ops).
          const reaped = await reapUnclaimedEngagements(env.DB, {});
          return json({ ok: true, pool: await poolCounts(env.DB), reaped_demo: reaped.reaped });
        } catch {
          return json({ error: "internal" }, 500);
        }
      }
      if (p === "/admin/tenant-pool/provision" && method === "POST") {
        const denied = adminGate(req, env);
        if (denied) return denied;
        if (!env.DB) return json({ error: "db_not_bound" }, 503);
        let b;
        try {
          b = await req.json();
        } catch {
          return json({ error: "bad json" }, 400);
        }
        try {
          const made = await provisionEngagements(env.DB, {
            tier: String(b?.tier || ""),
            count: clampInt(b?.count, 1, 100, 25),
          });
          return json({ ok: true, tier: made.tier, created: made.made.length, pool: made.pool });
        } catch (e) {
          return json({ error: String(e?.message || "provision_failed") }, 422);
        }
      }
      if (p === "/admin/engagements" && method === "GET") {
        const denied = adminGate(req, env);
        if (denied) return denied;
        if (!env.DB) return json({ error: "db_not_bound" }, 503);
        const state = url.searchParams.get("state") || "claimed";
        if (!["unclaimed", "claimed", "delivered", "expired"].includes(state)) return json({ error: "bad state" }, 422);
        const limit = clampInt(url.searchParams.get("limit"), 1, 200, 50);
        try {
          const rows = await env.DB
            .prepare(
              "SELECT id, tier, state, claim_ref, buyer_email, subject_domain, note, created_at, claimed_at, delivered_at " +
                "FROM audit_engagements WHERE state = ? ORDER BY COALESCE(claimed_at, created_at) DESC LIMIT ?"
            )
            .bind(state, limit)
            .all();
          return json({ ok: true, state, engagements: rows.results || [] });
        } catch {
          return json({ error: "internal" }, 500);
        }
      }
      const deliveredMatch = /^\/admin\/engagements\/([^/]+)\/delivered$/.exec(p);
      if (deliveredMatch && method === "POST") {
        const denied = adminGate(req, env);
        if (denied) return denied;
        if (!env.DB) return json({ error: "db_not_bound" }, 503);
        const id = decodeURIComponent(deliveredMatch[1]);
        try {
          const row = await env.DB.prepare("SELECT * FROM audit_engagements WHERE id = ?").bind(id).first();
          if (!row) return json({ error: "not_found" }, 404);
          if (row.state !== "claimed") return json({ error: "not_claimed", state: row.state }, 409);
          await env.DB
            .prepare("UPDATE audit_engagements SET state = 'delivered', delivered_at = ? WHERE id = ? AND state = 'claimed'")
            .bind(iso(Date.now()), id)
            .run();
          return json({ ok: true, id, state: "delivered" });
        } catch {
          return json({ error: "internal" }, 500);
        }
      }

      return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title><p>Not found. <a href="/mechanism-audit">Mechanism Audit</a></p>`, 404);
    };
    const r = await out();
    return head ? new Response(null, { status: r.status, headers: r.headers }) : r;
  },
};
export { esc };
