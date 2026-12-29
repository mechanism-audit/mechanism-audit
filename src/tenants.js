// Coldread (Mechanism Audit) tenant-pool module — venture-specific
// adaptation of the shared pool pattern (TENANT-DESIGN.md §§1–2; flow doc:
// tenant-flows/04-coldread-flow.md).
//
// Wired 2026-12-29 into src/index.js (drop-in source of truth:
// tenant-flows/code/coldread-tenants.mjs). The worker remains product-pages
// only (offer / self-check / health); there is no buyer account to assign. This
// module formalizes the existing external claim moment — Whop checkout
// ($450, MA_CHECKOUT_URL) → operator-delivered audit — as engagement shells
// claimed by payment reference. Delivery stays operator-run; NO mail sending
// and NO outreach machinery lives here (that engine was removed 2026-12-29
// and must stay removed: this module only moves D1 rows).
//
// Coldread-specific decisions baked in here:
//   - Tenant = audit_engagement row. Paid shells claim from a NEW
//     signature-verified POST /webhook/whop; demo shells claim from a new
//     POST /self-check/claim {email, domain} (idempotent by
//     demo:<sha256(email|domain)>).
//   - FAIL CLOSED on the webhook: no WHOP_WEBHOOK_SECRET configured → 503,
//     bad signature → 401, never a claim. The secret is a NEW secret_text
//     prerequisite for wiring (see flow doc §14) — inventing one in code or
//     accepting unsigned claims would reopen the surface certification
//     closed.
//   - Pool-empty on a PAID webhook creates the claimed engagement row
//     directly (createClaimedEngagement): there is no legacy creation path
//     to fall back to, and a paid order must never be lost to pool state.
//   - Paid shells never auto-reap; demo shells reap after 30 days.

const iso = (ms) => new Date(ms).toISOString();
const noDash = () => crypto.randomUUID().replace(/-/g, '');

export const POOL_TIERS = { demo: {}, paid: {} };

async function sha256hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export { sha256hex };

export async function poolCount(db, tier) {
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM audit_engagements WHERE state = 'unclaimed' AND tier = ?")
    .bind(tier)
    .first();
  return Number(r?.n || 0);
}

export async function poolCounts(db) {
  const r = await db
    .prepare("SELECT tier, COUNT(*) AS n FROM audit_engagements WHERE state = 'unclaimed' GROUP BY tier")
    .bind()
    .all();
  return Object.fromEntries((r.results || []).map((x) => [x.tier, Number(x.n)]));
}

/** Create `count` unclaimed engagement shells of one tier. Admin/batch only. */
export async function provisionEngagements(db, { tier, count = 25, now = Date.now(), idGen = noDash } = {}) {
  if (!POOL_TIERS[tier]) throw new Error('unknown Coldread pool tier: ' + tier);
  const made = [];
  for (let i = 0; i < count; i++) {
    const id = 'eng_' + idGen().slice(0, 16);
    try {
      await db
        .prepare("INSERT INTO audit_engagements (id, tier, state, created_at) VALUES (?, ?, 'unclaimed', ?)")
        .bind(id, tier, iso(now))
        .run();
      made.push(id);
    } catch {
      // PRIMARY KEY collision — skip and continue the batch.
    }
  }
  return { tier, made, pool: await poolCount(db, tier) };
}

/** Insert an engagement already in 'claimed' state. This is the pool-empty
 *  fallback for paid webhooks (and demo claims) — the row IS the delivery
 *  queue entry, so creating it inline can never lose a sale. */
export async function createClaimedEngagement(db, { tier, claimRef, email = '', domain = '', note = '', now = Date.now() } = {}) {
  const id = 'eng_' + noDash().slice(0, 16);
  const at = iso(now);
  await db
    .prepare(
      "INSERT INTO audit_engagements (id, tier, state, claim_ref, buyer_email, subject_domain, note, created_at, claimed_at) " +
        "VALUES (?, ?, 'claimed', ?, ?, ?, ?, ?, ?)"
    )
    .bind(id, tier, claimRef, String(email || '').slice(0, 180), String(domain || '').slice(0, 253), String(note || '').slice(0, 500), at, at)
    .run();
  const engagement = await db.prepare('SELECT * FROM audit_engagements WHERE id = ?').bind(id).first();
  return { ok: true, reused: false, fallbackCreated: true, engagement };
}

/**
 * Assign the oldest unclaimed shell of `tier` to a claimant, idempotent by
 * claimRef (Whop order/payment id for paid; demo:<sha256(email|domain)> for
 * demo). Conditional UPDATE on state='unclaimed'; a lost race takes the next
 * shell. Returns { ok:true, reused, engagement } | { ok:false, reason:'pool_empty'|'unknown_tier'|'missing_ref' }
 */
export async function claimEngagement(db, { tier, claimRef, email = '', domain = '', note = '', now = Date.now() } = {}) {
  if (!POOL_TIERS[tier]) return { ok: false, reason: 'unknown_tier' };
  if (!claimRef) return { ok: false, reason: 'missing_ref' };
  const prior = await db.prepare('SELECT * FROM audit_engagements WHERE claim_ref = ?').bind(claimRef).first();
  if (prior) return { ok: true, reused: true, engagement: prior };
  const at = iso(now);
  for (let attempt = 0; attempt < 10; attempt++) {
    const cand = await db
      .prepare("SELECT id FROM audit_engagements WHERE state = 'unclaimed' AND tier = ? ORDER BY created_at ASC LIMIT 1")
      .bind(tier)
      .first();
    if (!cand) return { ok: false, reason: 'pool_empty' };
    const res = await db
      .prepare(
        "UPDATE audit_engagements SET state = 'claimed', claim_ref = ?, buyer_email = ?, subject_domain = ?, note = ?, claimed_at = ? " +
          "WHERE id = ? AND state = 'unclaimed' AND tier = ?"
      )
      .bind(claimRef, String(email || '').slice(0, 180), String(domain || '').slice(0, 253), String(note || '').slice(0, 500), at, cand.id, tier)
      .run();
    if (Number(res.meta?.changes || 0) === 1) {
      const engagement = await db.prepare('SELECT * FROM audit_engagements WHERE id = ?').bind(cand.id).first();
      return { ok: true, reused: false, engagement };
    }
  }
  return { ok: false, reason: 'pool_empty' };
}

/** Demo claim reference: one demo engagement per (email, domain) prospect. */
export async function demoClaimRef(email, domain) {
  const clean = `${String(email || '').trim().toLowerCase()}|${String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`;
  return 'demo:' + (await sha256hex(clean));
}

/** Delete unclaimed demo shells older than maxAgeDays. Paid shells never reap. */
export async function reapUnclaimedEngagements(db, { now = Date.now(), maxAgeDays = 30 } = {}) {
  const cutoff = iso(now - maxAgeDays * 864e5);
  const rows =
    (await db
      .prepare("SELECT id FROM audit_engagements WHERE state = 'unclaimed' AND tier = 'demo' AND created_at < ?")
      .bind(cutoff)
      .all()).results || [];
  let reaped = 0;
  for (const row of rows) {
    const res = await db
      .prepare("DELETE FROM audit_engagements WHERE id = ? AND state = 'unclaimed' AND tier = 'demo'")
      .bind(row.id)
      .run();
    reaped += Number(res.meta?.changes || 0);
  }
  return { tier: 'demo', reaped, remaining: await poolCount(db, 'demo') };
}

// ---- Whop webhook (Standard Webhooks / Svix-style HMAC-SHA256) ----
// Adapted from the portfolio's existing verifier pattern (Proofhand
// verifyStandardWebhook, KiLN verifyWhop) so Coldread has one consistent
// fail-closed shape. Returns booleans only; handlePaidWebhook maps to HTTP.

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export async function verifyWhopSignature({ secret, id, timestamp, signatureHeader, raw, nowSec }) {
  try {
    if (!secret || !id || !timestamp || !signatureHeader) return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || !Number.isFinite(nowSec) || Math.abs(nowSec - ts) > 300) return false;
    const secretB64 = String(secret).startsWith('whsec_') ? String(secret).slice(6) : String(secret);
    let keyBytes;
    try {
      keyBytes = b64ToBytes(secretB64);
    } catch {
      keyBytes = new TextEncoder().encode(String(secret));
    }
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const data = new TextEncoder().encode(`${id}.${timestamp}.${raw}`);
    const expected = bytesToB64(new Uint8Array(await crypto.subtle.sign('HMAC', key, data)));
    let matched = false;
    for (const part of String(signatureHeader).split(/\s+/).filter(Boolean)) {
      const v = part.startsWith('v1,') ? part.slice(3) : part;
      if (v.length !== expected.length) continue;
      let diff = 0;
      for (let i = 0; i < v.length; i++) diff |= v.charCodeAt(i) ^ expected.charCodeAt(i);
      if (diff === 0) matched = true;
    }
    return matched;
  } catch {
    return false;
  }
}

function headerGet(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  return headers[name] ?? headers[name.toLowerCase()] ?? null;
}

const successfulPayment = (type, data) => {
  const action = String(type || '').toLowerCase();
  if (/payment[._]succeeded$/.test(action) || /^order[._](?:paid|completed)$/.test(action)) return true;
  if (!/payment|order/.test(action) || /fail|refund|cancel|expire|invalid/.test(action)) return false;
  return /^(?:paid|succeeded|successful|complete|completed)$/.test(String(data?.payment_status || data?.status || '').toLowerCase());
};

/**
 * POST /webhook/whop handler core. Pure-ish: takes the raw body + headers +
 * env ({WHOP_WEBHOOK_SECRET, MA_WHOP_PLAN_ID?}) and returns {status, body}
 * for the fetch adapter in src/index.js to render with lib.js json().
 * Flow: signature (fail-closed) → event dedupe → payment evidence →
 * product allowlist (when MA_WHOP_PLAN_ID set) → claim paid shell, or
 * create-on-demand engagement when the pool is empty.
 */
export async function handlePaidWebhook(db, { raw, headers, env = {}, now = Date.now() } = {}) {
  const secret = env.WHOP_WEBHOOK_SECRET;
  if (!secret) return { status: 503, body: { error: 'webhook_secret_not_configured' } };
  const wid = headerGet(headers, 'webhook-id');
  const sigOk = await verifyWhopSignature({
    secret,
    id: wid,
    timestamp: headerGet(headers, 'webhook-timestamp'),
    signatureHeader: headerGet(headers, 'webhook-signature'),
    raw,
    nowSec: Math.floor(now / 1000),
  });
  if (!sigOk) return { status: 401, body: { error: 'invalid signature' } };

  let evt;
  try {
    evt = JSON.parse(raw);
  } catch {
    return { status: 400, body: { error: 'bad json' } };
  }
  const eventId = String(evt?.id || evt?.event_id || wid || '');
  if (!eventId) return { status: 400, body: { error: 'no event id' } };
  const type = String(evt?.type || evt?.event || evt?.action || 'unknown');
  const data = evt?.data && typeof evt.data === 'object' ? evt.data : evt;

  const seen = await db.prepare('SELECT event_id, engagement_id FROM whop_events WHERE event_id = ?').bind(eventId).first();
  if (seen) return { status: 200, body: { ok: true, duplicate: true, engagement_id: seen.engagement_id || null } };

  const recordEvent = async (engagementId) => {
    await db
      .prepare('INSERT OR IGNORE INTO whop_events (event_id, type, payload_sha256, engagement_id) VALUES (?, ?, ?, ?)')
      .bind(eventId, type, await sha256hex(raw), engagementId || null)
      .run();
  };

  if (!successfulPayment(type, data)) {
    await recordEvent(null);
    return { status: 200, body: { ok: true, ignored: type } };
  }

  const planId = String(data?.plan_id || data?.product_id || data?.plan?.id || data?.product?.id || data?.access_pass?.id || '');
  const allowed = String(env.MA_WHOP_PLAN_ID || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.length && planId && !allowed.includes(planId)) {
    await recordEvent(null);
    return { status: 200, body: { ok: true, ignored: 'unmapped_product' } };
  }

  const orderId = String(data?.order_id || data?.payment_id || data?.id || eventId);
  const email = String(data?.customer_email || data?.email || data?.customer?.email || data?.user?.email || '');
  const domain = String(data?.company_domain || data?.domain || data?.company?.domain || '');

  let claim = await claimEngagement(db, { tier: 'paid', claimRef: orderId, email, domain, now });
  if (!claim.ok && claim.reason === 'pool_empty') {
    claim = await createClaimedEngagement(db, { tier: 'paid', claimRef: orderId, email, domain, now });
  }
  if (!claim.ok) return { status: 500, body: { error: 'claim_failed' } };
  await recordEvent(claim.engagement?.id);
  return {
    status: 200,
    body: { ok: true, engagement_id: claim.engagement?.id || null, reused: Boolean(claim.reused), fallback_created: Boolean(claim.fallbackCreated) },
  };
}
