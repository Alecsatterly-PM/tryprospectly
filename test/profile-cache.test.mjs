// Run with: npm test
import { mock, test } from "node:test";
import assert from "node:assert";
const root = process.cwd();
// Synthetic record in the shape a lower PDL plan returns: home location masked as `true`,
// only the current job's location available.
const raw = {
  full_name: "Sample Person", job_title: "Senior Backend Engineer", job_company_name: "Example Co",
  inferred_years_experience: 8, location_name: true, location_locality: true, location_metro: true,
  location_region: true, location_country: "United States", emails: true, skills: ["go", "postgresql"],
  experience: [{ is_primary: true, title: { name: "Senior Backend Engineer" }, company: { name: "Example Co" },
    location_names: ["Austin, Texas, United States"], start_date: "2022-01" }],
  education: [],
};

const plan = { role_summary:"", title_variants:["senior backend engineer"], title_keywords:["backend"], seniority_levels:[], must_have_skills:["go"], nice_to_have_skills:[], industries:[], min_years_experience:null, max_years_experience:null,
  location:{remote_ok:false, locality:"austin", metro:"austin, texas", region:"texas", country:"united states"}, exclude_titles:["intern"], exclude_companies:[], evaluation_criteria:["x"], explanation:"" };
mock.module(root + "/lib/claude.js", { namedExports: {
  extractStructured: async () => { throw new Error("no Claude in this test"); }, // insights must cope
  planSearch: async () => plan,
  rankBatch: async (_j, _p, batch) => batch.map((c, i) => ({ id: c.id, scores: { current_title: 80 - i, location: 80, past_titles: 80, skills: 80, education: 80, experience: 80, industry: 80 }, meets_must_haves: true, headline: "", rationale: "", strengths: [], gaps: [] })),
}});

// Fake PDL universe: 100 Austin backend engineers. Honors the must_not id exclusion.
const universe = Array.from({ length: 100 }, (_, i) => ({ ...raw, id: `pdl-${i}` }));
const calls = [];
let credits = 28;
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  const ex = new Set((body.query.bool.must_not || []).flatMap((c) => c.terms?.id || []));
  const avail = universe.filter((p) => !ex.has(p.id));
  const data = avail.slice(0, body.size);
  credits -= data.length;
  calls.push({ size: body.size, excluded: ex.size });
  return new Response(JSON.stringify({ status: 200, total: avail.length, data }), {
    headers: { "x-call-credits-spent": String(data.length), "x-totallimit-remaining": String(credits) },
  });
};
process.env.PDL_API_KEY = "x";

const { runSourcing } = await import(root + "/lib/agent.js");
const { createProfileCache } = await import(root + "/lib/profile-cache.js");
const mem = new Map();
const store = { setJSON: async (k, v) => void mem.set(k, structuredClone(v)), get: async (k) => mem.get(k) ?? null,
  list: async ({ prefix }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) };

async function run(id, opts = {}) {
  let result;
  await runSourcing({ title: "t", description: "d" }, opts, (e) => { if (e.type === "result") result = e; }, { profileCache: createProfileCache(store), runId: id });
  return result;
}

test("first search buys only 10 and reports the full match count for free", async () => {
  const r = await run("run-one-0001");
  assert.deepEqual(calls, [{ size: 10, excluded: 0 }]);
  assert.equal(r.stats.bought, 10);
  assert.equal(r.stats.creditsSpent, 10);
  assert.equal(r.stats.creditsRemaining, 18);
  assert.equal(r.stats.matchCount.total, 100);
  assert.equal(r.shortlist.length, 10);
  assert.equal(r.shortlist.every((s) => !s.saved), true);
  // Market insights come back without extra credits, even when salary data is unavailable.
  assert.equal(r.insights.talent.sampleSize, 10);
  assert.equal(r.insights.talent.employers[0].name, "Example Co");
  assert.equal(r.insights.salary, null);
  assert.deepEqual(calls, [{ size: 10, excluded: 0 }], "no extra paid calls for insights");
});

test("second search reuses the 10 saved, buys 10 different ones, count still 100", async () => {
  calls.length = 0;
  const r = await run("run-two-0002");
  assert.deepEqual(calls, [{ size: 10, excluded: 10 }]);
  assert.equal(r.stats.fromSaved, 10);
  assert.equal(r.stats.bought, 10);
  assert.equal(r.stats.matchCount.total, 100, "PDL total (90) + saved matches (10)");
  assert.equal(r.shortlist.length, 10);
});

test("once saved profiles fill the pool, PDL is not called at all", async () => {
  calls.length = 0;
  const r = await run("run-three-003");
  assert.equal(calls.length, 0);
  assert.equal(r.stats.bought, 0);
  assert.equal(r.stats.matchCount, null);
  assert.equal(r.shortlist.every((s) => s.saved), true);
});

test("the credit cap is respected", async () => {
  calls.length = 0;
  const r = await run("run-four-0004", { maxNew: 3, shortlistSize: 50 });
  assert.equal(calls.reduce((n, c) => n + c.size, 0), 3);
  assert.equal(r.stats.bought, 3);
});

test("nobody is ever bought twice across runs", async () => {
  const idx = [...mem.entries()].filter(([k]) => k.startsWith("idx/")).flatMap(([, v]) => v.map((e) => e.id));
  assert.equal(new Set(idx).size, idx.length);
  assert.equal(idx.length, 23);
});

test("domain tiers require experience at a domain company, current or past", async () => {
  const { indexEntry, matchesTier } = await import(root + "/lib/profile-cache.js");
  const { buildTiers } = await import(root + "/lib/pdl.js");
  const p = { ...plan, title_variants: ["director of product management"], domain: { name: "HR tech", required: true, companies: ["phenom", "smartrecruiters"], industries: ["computer software"] } };
  const tiers = buildTiers(p);
  assert.equal(tiers[0].domain, true);
  assert.match(tiers[0].label, /HR tech experience/);
  const person = (employers) => ({
    ...raw, job_title: "Director of Product Management", job_company_name: employers[0],
    experience: employers.map((name, i) => ({ is_primary: i === 0, company: { name }, location_names: ["Austin, Texas, United States"] })),
  });
  assert.equal(matchesTier(indexEntry(person(["Korn Ferry", "SmartRecruiters"])), p, tiers[0]), true, "past employer counts");
  assert.equal(matchesTier(indexEntry(person(["Acme Bank"])), p, tiers[0]), false);
  assert.equal(matchesTier(indexEntry(person(["Acme Bank"])), p, tiers.find((t) => !t.domain)), true, "still eligible in non-domain tiers");
});

test("commute radius: only towns within the radius, each tied to its state", async () => {
  const { buildTiers, buildQuery, commuteTowns } = await import(root + "/lib/pdl.js");
  const { matchesTier } = await import(root + "/lib/profile-cache.js");
  const loc = { remote_ok: false, locality: "lansdale", metro: "philadelphia, pennsylvania", region: "pennsylvania", country: "united states", radius: 20,
    nearby: [{ locality: "north wales", region: "pennsylvania", miles: 4 }, { locality: "ambler", region: "pennsylvania", miles: 9 },
             { locality: "philadelphia", region: "pennsylvania", miles: 25 }] };
  const p = { ...plan, location: loc };
  const tiers = buildTiers(p);
  assert.deepEqual(tiers.map((t) => t.scope), ["commute", "commute", "metro", "region", "country"]);
  assert.match(tiers[0].label, /within 20 mi of Lansdale, Pennsylvania/);
  assert.deepEqual([...commuteTowns(loc).get("pennsylvania")].sort(), ["ambler", "lansdale", "north wales"]);
  const q = JSON.stringify(buildQuery(p, tiers[0]));
  assert.ok(!q.includes("philadelphia"), "Philadelphia (25 mi) is outside a 20-mile radius");
  assert.ok(q.includes('"location_region":"pennsylvania"'));
  const e = (l, r) => ({ t: "senior backend engineer", l, r, c: "united states" });
  assert.equal(matchesTier(e("ambler", "pennsylvania"), p, tiers[0]), true);
  assert.equal(matchesTier(e("philadelphia", "pennsylvania"), p, tiers[0]), false);
  assert.equal(matchesTier(e("ambler", "ohio"), p, tiers[0]), false, "same town name, wrong state");
  assert.equal(matchesTier(e("philadelphia", "pennsylvania"), { ...p, location: { ...loc, radius: 30 } }, tiers[0]), true);
  assert.equal(matchesTier({ ...e(null, "pennsylvania"), nc: "lansdale", nr: 20 }, p, tiers[0]), true, "verified by an earlier commute search");
});

test("0 new profiles = library only: no paid call at all", async () => {
  calls.length = 0;
  const r = await run("run-zero-0005", { maxNew: 0, shortlistSize: 5 });
  assert.equal(calls.length, 0);
  assert.equal(r.stats.bought, 0);
  assert.ok(r.stats.fromSaved > 0, "still screens saved profiles");
});
