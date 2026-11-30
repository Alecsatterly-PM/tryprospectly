// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { accountOverview } from "../lib/admin-overview.js";

test("accounts: free vs paying, test payments and internal accounts", async () => {
  delete process.env.SUPABASE_URL;
  const day = 864e5, now = Date.now();
  const data = {
    "a/11111111-1111-4111-8111-111111111111": { userId: "11111111-1111-4111-8111-111111111111", email: "rec@agency.com", granted: 135, used: 20, createdAt: now - 3 * day,
      ledger: [{ at: now - 3 * day, delta: 10, reason: "Welcome credits" }, { at: now - 2 * day, delta: 25, ref: "stripe:cs_live_a", reason: "Purchased" }, { at: now - day, delta: 100, ref: "stripe:pi_b", reason: "Auto top-up" }] },
    "a/22222222-2222-4222-8222-222222222222": { userId: "22222222-2222-4222-8222-222222222222", email: "new@startup.io", granted: 10, used: 0, createdAt: now - day, ledger: [] },
    "a/33333333-3333-4333-8333-333333333333": { userId: "33333333-3333-4333-8333-333333333333", email: "alec@nexthustle.com", granted: 35, used: 0, createdAt: now - 40 * day,
      ledger: [{ at: now - 39 * day, delta: 25, ref: "stripe:cs_test_x", reason: "Purchased" }] },
    "a/stripe-webhook-test": { userId: "stripe-webhook-test", email: null, granted: 5, used: 0, createdAt: now - 5 * day, ledger: [] },
  };
  const store = { list: async () => ({ blobs: Object.keys(data).map((key) => ({ key })) }), get: async (k) => data[k] };
  const { rows } = await accountOverview(store);
  const by = Object.fromEntries(rows.map((r) => [r.email || r.userId, r]));
  assert.equal(by["rec@agency.com"].purchases, 2);
  assert.equal(by["rec@agency.com"].spent, 19 + 69);
  assert.equal(by["rec@agency.com"].creditsBought, 125);
  assert.equal(by["rec@agency.com"].purchaseLog.length, 2);
  assert.equal(by["new@startup.io"].purchases, 0);
  assert.equal(by["alec@nexthustle.com"].purchases, 0, "test-mode payments don't count");
  assert.equal(by["alec@nexthustle.com"].testPurchases, 1);
  assert.ok(by["alec@nexthustle.com"].internal && by["stripe-webhook-test"].internal);
  assert.ok(!by["rec@agency.com"].internal);
  assert.equal(rows[0].email, "new@startup.io", "newest first");
});
