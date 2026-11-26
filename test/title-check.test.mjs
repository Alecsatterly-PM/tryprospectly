// Run with: npm test
import { mock, test } from "node:test";
import assert from "node:assert";

const root = process.cwd();
process.env.PDL_API_KEY = "test";
process.env.ANTHROPIC_API_KEY = "test";
delete process.env.DEMO_MODE;

const PROFILES = { "director of product management": 13028, "head of product": 15210, "director of product": 2797, "product wizard": 12 };
globalThis.fetch = async (url) => {
  const text = new URL(url).searchParams.get("text");
  const data = Object.entries(PROFILES).filter(([n]) => n.startsWith(text)).map(([name, count]) => ({ name: name.replace(/\b\w/g, (c) => c.toUpperCase()), count }));
  return new Response(JSON.stringify({ status: 200, data }));
};
let claudeCalls = 0;
mock.module(root + "/lib/claude.js", { namedExports: {
  extractStructured: async () => { claudeCalls++; return { titles: ["Director of Product Management", "Chief Vibes Officer", "Head of Product", "Director of Product"] }; },
}});
const { checkTitle, COMMON_TITLE_MIN } = await import(root + "/lib/suggest.js");

test("a title many profiles use passes without asking Claude", async () => {
  const r = await checkTitle({ title: "Director of Product Management" });
  assert.equal(r.status, "ok");
  assert.ok(r.count >= COMMON_TITLE_MIN);
  assert.equal(claudeCalls, 0);
});

test("a made-up title gets standard alternatives that real profiles use, in closest-match order", async () => {
  const r = await checkTitle({ title: "Director of AI products and tech badass", description: "Lead AI product strategy" });
  assert.equal(r.status, "rare");
  assert.equal(r.count, 0);
  assert.deepEqual(r.suggestions.map((s) => s.title), ["Director of Product Management", "Head of Product", "Director of Product"]);
  assert.ok(!r.suggestions.some((s) => /vibes/i.test(s.title)), "proposals no real profile uses are dropped");
});

test("a rare title (a handful of profiles) is flagged too", async () => {
  const r = await checkTitle({ title: "Product Wizard" });
  assert.equal(r.status, "rare");
  assert.equal(r.count, 12);
});

test("when profile counts are rate limited, Claude still judges the title instead of letting it through", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 429 });
  try {
    const r = await checkTitle({ title: "Chief Wizard of Shed Builders" });
    assert.equal(r.status, "rare");
    assert.equal(r.count, null);
    assert.ok(r.suggestions.length > 0);
  } finally { globalThis.fetch = realFetch; }
});
