// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";

process.env.PDL_API_KEY = "test";
delete process.env.DEMO_MODE;
let calls = 0;
globalThis.fetch = async (url) => {
  calls++;
  const u = new URL(url);
  assert.equal(u.pathname, "/v5/autocomplete");
  const data = {
    title: [{ name: "Product Manager", count: 365856 }, { name: "Prodcut Manager", count: 79 }],
    location: [{ name: "Lansdale, Pennsylvania, United States", count: 113976 }, { name: "Lansdowne, Ontario, Canada", count: 2469 }],
  }[u.searchParams.get("field")] || [];
  return new Response(JSON.stringify({ status: 200, data }));
};
const { suggest } = await import("../lib/suggest.js");

test("drops rare typo suggestions and tidies US locations", async () => {
  const t = await suggest("title", "prod");
  assert.deepEqual(t.items.map((i) => i.name), ["Product Manager"]);
  const l = await suggest("location", "lans");
  assert.deepEqual(l.items.map((i) => i.name), ["Lansdale, Pennsylvania", "Lansdowne, Ontario, Canada"]);
});

test("caches so the free daily allowance isn't spent twice on the same text", async () => {
  const before = calls;
  await suggest("title", "PROD ");
  assert.equal(calls, before, "same text (any case/spacing) served from cache");
});

test("ignores unknown fields and one-letter text without calling out", async () => {
  const before = calls;
  assert.deepEqual((await suggest("email", "jo")).items, []);
  assert.deepEqual((await suggest("title", "p")).items, []);
  assert.equal(calls, before);
});
