// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { buildTiers, buildQuery, locationLabel, matchedLocation, placesOf } from "../lib/pdl.js";
import { matchesTier } from "../lib/profile-cache.js";

const sf = { locality: "san francisco", metro: "san francisco, california", region: "california", country: "united states",
  nearby: [{ locality: "san francisco", region: "california", miles: 0 }, { locality: "oakland", region: "california", miles: 12 }, { locality: "san jose", region: "california", miles: 48 }] };
const ny = { locality: "new york", metro: "new york, new york", region: "new york", country: "united states",
  nearby: [{ locality: "new york", region: "new york", miles: 0 }, { locality: "hoboken", region: "new jersey", miles: 4 }] };
const tx = { locality: null, metro: null, region: "texas", country: "united states", nearby: [] };
const plan = (location) => ({ title_variants: ["product designer"], title_keywords: ["designer"], seniority_levels: [], must_have_skills: [], nice_to_have_skills: [],
  industries: [], domain: { name: "", required: false, companies: [], industries: [] }, exclude_titles: [], exclude_companies: [], location });

const multi = { remote_ok: false, ...sf, radius: 20, others: [ny, tx] };

test("every location is searched, at the same level", () => {
  const p = plan(multi);
  const tiers = buildTiers(p);
  assert.equal(tiers[0].scope, "commute");
  const q = JSON.stringify(buildQuery(p, tiers[0]));
  assert.match(q, /oakland/); assert.match(q, /hoboken/); assert.match(q, /"location_region":"texas"/);
  assert.doesNotMatch(q, /san jose/, "outside the 20 mi radius");
  const metro = JSON.stringify(buildQuery(p, tiers.find((t) => t.scope === "metro")));
  assert.match(metro, /san francisco, california/); assert.match(metro, /new york, new york/);
});

test("labels name every office", () => {
  assert.equal(locationLabel(multi, "commute"), "within 20 mi of San Francisco or New York, or Texas");
  assert.equal(locationLabel(multi, "region"), "California, New York or Texas");
  assert.equal(locationLabel({ ...sf, radius: 20 }, "commute"), "within 20 mi of San Francisco, California");
  assert.equal(locationLabel({ remote_ok: true, country: "united states", others: [{ country: "canada" }] }, "country"), "United States or Canada (remote)");
});

test("each person is tagged with the office they live near", () => {
  const m = matchedLocation(multi, "commute", { location_locality: "hoboken", location_region: "new jersey" });
  assert.equal(m.label, "Within 20 mi of New York"); assert.equal(m.center, "new york");
  const t = matchedLocation(multi, "commute", { location_locality: "austin", location_region: "texas" });
  assert.equal(t.label, "Texas"); assert.equal(t.scope, "region");
});

test("duplicates are dropped and the saved pool matches any office", () => {
  assert.equal(placesOf({ ...sf, others: [sf, ny] }).length, 2);
  const tier = buildTiers(plan(multi))[0];
  const e = (l, r) => ({ id: "x", t: "product designer", l, r, c: "united states" });
  assert.ok(matchesTier(e("hoboken", "new jersey"), plan(multi), tier));
  assert.ok(matchesTier(e("austin", "texas"), plan(multi), tier));
  assert.ok(!matchesTier(e("denver", "colorado"), plan(multi), tier));
});
