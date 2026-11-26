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
  planSearch: async () => plan,
  rankBatch: async (_j, _p, batch) => batch.map((c, i) => ({ id: c.id, fit_score: 80 - i, meets_must_haves: true, verdict: "good", headline: "", rationale: "", strengths: [], gaps: [] })),
}});

// Fake PDL universe: 100 Austin backend engineers. Honors the must_not id exclusion.
const universe = Array.from({ length: 100 }, (_, i) => ({ ...raw, id: `pdl-${i}` }));
const calls = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  const ex = new Set((body.query.bool.must_not || []).flatMap((c) => c.terms?.id || []));
  const avail = universe.filter((p) => !ex.has(p.id));
  calls.push({ size: body.size, excluded: ex.size });
  return new Response(JSON.stringify({ status: 200, total: avail.length, data: avail.slice(0, body.size) }));
};
process.env.PDL_API_KEY = "x";

const { runSourcing } = await import(root + "/lib/agent.js");
const { createProfileCache } = await import(root + "/lib/profile-cache.js");
const mem = new Map();
const store = { setJSON: async (k, v) => void mem.set(k, structuredClone(v)), get: async (k) => mem.get(k) ?? null,
  list: async ({ prefix }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) };

async function run(id, poolSize, shortlistSize = 20) {
  let result; const log = [];
  await runSourcing({ title: "t", description: "d" }, { poolSize, shortlistSize }, (e) => { log.push(e); if (e.type === "result") result = e; }, { profileCache: createProfileCache(store), runId: id });
  return result;
}

test("first search buys profiles and saves them", async () => {
  const r = await run("run-one-0001", 60);
  assert.equal(r.stats.fromSaved, 0);
  assert.equal(r.stats.bought, 60);
  assert.equal([...mem.keys()].filter((k) => k.startsWith("p/")).length, 60);
  assert.equal(r.shortlist.every((s) => !s.saved), true);
});

test("same search again reuses saved and buys nothing", async () => {
  calls.length = 0;
  const r = await run("run-two-0002", 60);
  assert.equal(r.stats.fromSaved, 60);
  assert.equal(r.stats.bought, 0);
  assert.equal(calls.length, 0, "no PDL call when saved profiles cover the pool");
  assert.equal(r.shortlist.every((s) => s.saved), true);
});

test("bigger search reuses 60 and buys only 40 new, excluding saved ids", async () => {
  calls.length = 0;
  const r = await run("run-three-003", 100, 50);
  assert.equal(r.stats.fromSaved, 60);
  assert.equal(r.stats.bought, 40);
  assert.equal(calls[0].excluded, 60);
  const ids = r.shortlist.map((s) => s.profile.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("nobody is ever bought twice across runs", async () => {
  const idx = [...mem.entries()].filter(([k]) => k.startsWith("idx/")).flatMap(([, v]) => v.map((e) => e.id));
  assert.equal(new Set(idx).size, idx.length);
  assert.equal(idx.length, 100);
});
