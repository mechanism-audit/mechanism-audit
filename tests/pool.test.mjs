// Tenant-pool tests (flow 04): the real src/tenants.js module + the real
// migration SQL on an in-memory node:sqlite database behind a D1-shaped shim,
// plus route-level checks through the worker fetch handler.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";
import * as T from "../src/tenants.js";

function makeDb() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../migrations/coldread-pool.sql", import.meta.url), "utf8"));
  return {
    prepare(qs) {
      const stmt = sql.prepare(qs);
      const args = [];
      const api = {
        bind(...a) {
          args.push(...a);
          return api;
        },
        async first() {
          return stmt.get(...args) ?? null;
        },
        async all() {
          return { results: stmt.all(...args) };
        },
        async run() {
          const r = stmt.run(...args);
          return { meta: { changes: Number(r.changes || 0) } };
        },
      };
      return api;
    },
  };
}

const b64 = (bytes) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const SECRET_B64 = b64(new Uint8Array(32).fill(7));
async function signedHeaders(raw, id = "evt_1", tsSec = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(SECRET_B64), (c) => c.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${tsSec}.${raw}`)));
  return { "webhook-id": id, "webhook-timestamp": String(tsSec), "webhook-signature": "v1," + b64(sig) };
}

const envFor = (db) => ({
  MA_CHECKOUT_URL: "https://whop.com/checkout/plan_ad7rpY2pcvOSL/",
  DB: db,
  ADMIN_TOKEN: "test-token-123",
  WHOP_WEBHOOK_SECRET: "whsec_" + SECRET_B64,
  MA_WHOP_PLAN_ID: "plan_ad7rpY2pcvOSL",
});
const call = (db, path, init = {}) =>
  worker.fetch(new Request(`https://desk.test${path}`, init), envFor(db), {});
const bearer = { authorization: "Bearer test-token-123" };

test("module: paid shell claims by order ref, demo claim idempotent, tier isolation", async () => {
  const db = makeDb();
  await T.provisionEngagements(db, { tier: "paid", count: 1 });
  await T.provisionEngagements(db, { tier: "demo", count: 1 });
  assert.equal(await T.poolCount(db, "paid"), 1);

  const claim = await T.claimEngagement(db, { tier: "paid", claimRef: "order_9", email: "buyer@example.com", domain: "shop.example.com" });
  assert.equal(claim.ok, true);
  assert.equal(claim.engagement.state, "claimed");
  const retry = await T.claimEngagement(db, { tier: "paid", claimRef: "order_9", email: "buyer@example.com" });
  assert.equal(retry.reused, true);
  assert.equal(retry.engagement.id, claim.engagement.id);
  const noPaidLeft = await T.claimEngagement(db, { tier: "paid", claimRef: "order_10" });
  assert.equal(noPaidLeft.reason, "pool_empty", "caller falls back to createClaimedEngagement — never loses the sale");

  const ref = await T.demoClaimRef("Prospect@Example.com", "https://example.com/pricing");
  const demo = await T.claimEngagement(db, { tier: "demo", claimRef: ref, email: "prospect@example.com", domain: "example.com" });
  assert.equal(demo.ok, true);
  const demoRetry = await T.claimEngagement(db, { tier: "demo", claimRef: ref, email: "prospect@example.com" });
  assert.equal(demoRetry.reused, true);
});

test("module: reap removes only stale demo shells, direct claimed fallback works", async () => {
  const db = makeDb();
  const old = Date.now() - 40 * 864e5;
  await T.provisionEngagements(db, { tier: "demo", count: 1, now: old });
  await T.provisionEngagements(db, { tier: "paid", count: 1, now: old });
  const reaped = await T.reapUnclaimedEngagements(db, {});
  assert.equal(reaped.reaped, 1);
  assert.equal(await T.poolCount(db, "paid"), 1, "paid shells never auto-reap");
  const created = await T.createClaimedEngagement(db, { tier: "paid", claimRef: "order_fb", email: "x@y.co" });
  assert.equal(created.fallbackCreated, true);
  assert.equal(created.engagement.state, "claimed");
});

test("webhook: valid signature claims paid shell; tamper 401; no secret 503; duplicate dedupes; pool-empty falls back", async () => {
  const db = makeDb();
  await T.provisionEngagements(db, { tier: "paid", count: 1 });
  const env = envFor(db);
  const raw = JSON.stringify({ id: "evt_1", type: "payment.succeeded", data: { order_id: "order_77", customer_email: "buyer@example.com", plan_id: "plan_ad7rpY2pcvOSL", domain: "shop.example.com" } });
  const headers = await signedHeaders(raw);

  assert.equal((await T.handlePaidWebhook(db, { raw, headers, env: {} })).status, 503);
  assert.equal((await T.handlePaidWebhook(db, { raw: raw.replace("buyer@", "evil@"), headers, env })).status, 401);

  const ok = await T.handlePaidWebhook(db, { raw, headers, env });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.ok(ok.body.engagement_id);
  assert.equal(await T.poolCount(db, "paid"), 0);

  const dup = await T.handlePaidWebhook(db, { raw, headers, env });
  assert.equal(dup.body.duplicate, true);
  assert.equal(dup.body.engagement_id, ok.body.engagement_id);

  const raw2 = JSON.stringify({ id: "evt_2", type: "payment.succeeded", data: { order_id: "order_78", customer_email: "two@example.com", plan_id: "plan_ad7rpY2pcvOSL" } });
  const ok2 = await T.handlePaidWebhook(db, { raw: raw2, headers: await signedHeaders(raw2, "evt_2"), env });
  assert.equal(ok2.status, 200);
  assert.equal(ok2.body.fallback_created, true);
});

test("routes: signed webhook POST claims through the worker; unsigned -> 401", async () => {
  const db = makeDb();
  await T.provisionEngagements(db, { tier: "paid", count: 1 });
  const raw = JSON.stringify({ id: "evt_9", type: "payment.succeeded", data: { order_id: "order_99", customer_email: "route@example.com", plan_id: "plan_ad7rpY2pcvOSL" } });
  const headers = await signedHeaders(raw, "evt_9");

  const bad = await call(db, "/webhook/whop", { method: "POST", headers: { "content-type": "application/json", ...headers, "webhook-signature": "v1,bogus" }, body: raw });
  assert.equal(bad.status, 401);

  const good = await call(db, "/webhook/whop", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw });
  assert.equal(good.status, 200);
  const body = await good.json();
  assert.equal(body.ok, true);
  assert.ok(body.engagement_id);
  assert.equal(await T.poolCount(db, "paid"), 0);
});

test("routes: demo claim JSON idempotent, form renders confirmation, honeypot stores nothing", async () => {
  const db = makeDb();
  await T.provisionEngagements(db, { tier: "demo", count: 2 });
  const jsonInit = (payload) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });

  const first = await call(db, "/self-check/claim", jsonInit({ email: "Prospect@Example.com", domain: "https://example.com/pricing" }));
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.ok, true);
  assert.ok(firstBody.engagement_id);
  assert.equal(firstBody.reused, false);

  const again = await call(db, "/self-check/claim", jsonInit({ email: "prospect@example.com", domain: "example.com" }));
  const againBody = await again.json();
  assert.equal(againBody.reused, true);
  assert.equal(againBody.engagement_id, firstBody.engagement_id);

  const form = await call(db, "/self-check/claim", {
    method: "POST",
    body: new URLSearchParams({ email: "form@example.com", domain: "form.example.com" }),
  });
  assert.equal(form.status, 200);
  assert.match(await form.text(), /Noted\./);

  const bot = await call(db, "/self-check/claim", {
    method: "POST",
    body: new URLSearchParams({ email: "bot@example.com", domain: "bot.example.com", company_site_url: "https://spam.example" }),
  });
  assert.equal(bot.status, 200);
  assert.match(await bot.text(), /Noted\./);
  const botRow = await db.prepare("SELECT id FROM audit_engagements WHERE buyer_email = ?").bind("bot@example.com").first();
  assert.equal(botRow, null, "honeypot fills must not create an engagement");

  const badEmail = await call(db, "/self-check/claim", jsonInit({ email: "not-an-email", domain: "example.com" }));
  assert.equal(badEmail.status, 400);
});

test("routes: admin gate, provision, claimed queue, mark delivered", async () => {
  const db = makeDb();

  assert.equal((await call(db, "/admin/tenant-pool/counts")).status, 401);

  const counts0 = await (await call(db, "/admin/tenant-pool/counts", { headers: bearer })).json();
  assert.equal(counts0.ok, true);
  assert.deepEqual(counts0.pool, {});

  const prov = await call(db, "/admin/tenant-pool/provision", {
    method: "POST",
    headers: { ...bearer, "content-type": "application/json" },
    body: JSON.stringify({ tier: "paid", count: 2 }),
  });
  assert.equal(prov.status, 200);
  const provBody = await prov.json();
  assert.equal(provBody.created, 2);
  assert.equal(provBody.pool, 2); // provisionEngagements returns the tier's unclaimed count

  const badTier = await call(db, "/admin/tenant-pool/provision", {
    method: "POST",
    headers: { ...bearer, "content-type": "application/json" },
    body: JSON.stringify({ tier: "bogus", count: 1 }),
  });
  assert.equal(badTier.status, 422);

  // Claim one demo engagement, then work the operator queue.
  await T.provisionEngagements(db, { tier: "demo", count: 1 });
  const claimRes = await call(db, "/self-check/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "queued@example.com", domain: "queued.example.com" }),
  });
  const { engagement_id } = await claimRes.json();

  const queue = await (await call(db, "/admin/engagements?state=claimed", { headers: bearer })).json();
  assert.equal(queue.engagements.length, 1);
  assert.equal(queue.engagements[0].id, engagement_id);
  assert.equal(queue.engagements[0].buyer_email, "queued@example.com");

  const missing = await call(db, "/admin/engagements/eng_nope/delivered", { method: "POST", headers: bearer });
  assert.equal(missing.status, 404);

  const done = await call(db, `/admin/engagements/${engagement_id}/delivered`, { method: "POST", headers: bearer });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).state, "delivered");

  const twice = await call(db, `/admin/engagements/${engagement_id}/delivered`, { method: "POST", headers: bearer });
  assert.equal(twice.status, 409);
});
