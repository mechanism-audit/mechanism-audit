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
