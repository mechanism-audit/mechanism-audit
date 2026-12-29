import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env = { MA_CHECKOUT_URL: "https://whop.com/checkout/plan_example/" };
const call = (path, method = "GET") => worker.fetch(new Request(`https://desk.test${path}`, { method }), env, {});

test("product pages serve", async () => {
  const offer = await call("/");
  assert.equal(offer.status, 200);
  assert.match(await offer.text(), /Mechanism Audit/);
  assert.equal((await call("/mechanism-audit")).status, 200);
  assert.equal((await call("/self-check")).status, 200);
  const health = await (await call("/health")).json();
  assert.equal(health.ok, true);
});

test("outreach engine surface is gone (2026-12-29)", async () => {
  assert.equal((await call("/admin")).status, 404);
  assert.equal((await call("/admin/api/status")).status, 404);
  assert.equal((await call("/u?e=a@b.co&t=x")).status, 404);
  assert.equal((await call("/admin/run", "POST")).status, 404);
});

// Tenant pools (flow 04, wired 2026-12-29): only the new routes below are
// added; the certified-absent surface above stays 404. Both new surfaces fail
// closed: webhook without WHOP_WEBHOOK_SECRET -> 503, admin without
// ADMIN_TOKEN -> 503, admin with a bad/absent bearer -> 401.
test("tenant-pool routes fail closed without secrets (flow 04)", async () => {
  assert.equal((await call("/webhook/whop", "POST")).status, 503);
  assert.equal((await call("/admin/tenant-pool/counts")).status, 503);
  assert.equal((await call("/admin/tenant-pool/provision", "POST")).status, 503);
  assert.equal((await call("/admin/engagements")).status, 503);
  assert.equal((await call("/admin/engagements/eng_x/delivered", "POST")).status, 503);

  const env2 = { MA_CHECKOUT_URL: "https://whop.com/checkout/plan_example/", ADMIN_TOKEN: "test-token" };
  const call2 = (path, method = "GET", headers = {}) =>
    worker.fetch(new Request(`https://desk.test${path}`, { method, headers }), env2, {});
  assert.equal((await call2("/admin/tenant-pool/counts")).status, 401);
  assert.equal((await call2("/admin/tenant-pool/counts", "GET", { authorization: "Bearer wrong" })).status, 401);

  // Demo claim is POST-only; GET falls through to the certified 404.
  assert.equal((await call("/self-check/claim")).status, 404);
});
