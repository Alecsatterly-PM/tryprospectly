import { planSearch, rankBatch } from "./claude.js";
import { buildTiers, buildQuery, searchPeople, compactProfile, contactInfo } from "./pdl.js";
import * as demo from "./demo.js";

const RANK_BATCH_SIZE = 20;
const RANK_CONCURRENCY = 4;
// Upper bound on ids sent to PDL as exclusions in one query, to keep the request small.
const MAX_EXCLUDE_IDS = 5000;

// Keep the query shown in the UI readable when it excludes thousands of saved ids.
function summarizeMustNot(mustNot = []) {
  return mustNot.map((c) => (c.terms?.id ? { terms: { id: [`…${c.terms.id.length} already-paid-for profile ids`] } } : c));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}

/**
 * The sourcing agent pipeline:
 *   1. Claude reads the brief and writes a search plan (titles, skills, seniority, location...)
 *   2. We query People Data Labs, strictest first, widening only if the pool is too small
 *   3. Claude screens every profile against the brief and scores fit
 *   4. Top N by score (must-haves first) become the shortlist
 */
export async function runSourcing(job, opts, emit, { profileCache = null, runId = null } = {}) {
  const poolSize = clamp(opts.poolSize ?? 60, 20, 100);
  const shortlistSize = clamp(opts.shortlistSize ?? 20, 5, 50);
  const isDemo = process.env.DEMO_MODE === "true";
  const t0 = Date.now();

  // 1. Plan
  emit({ type: "status", step: "plan", message: "Reading your job brief and building a search strategy…" });
  const plan = isDemo ? demo.plan(job) : await planSearch(job);
  emit({ type: "plan", plan });

  // 2. Build the candidate pool. For each tier (strictest first) we take matching
  // profiles you already paid for, and only then buy what's still missing from PDL,
  // telling PDL to skip everyone already saved so nobody is paid for twice.
  const cache = isDemo ? null : profileCache;
  const records = new Map();
  const fromCache = new Set();
  const bought = [];
  const queries = [];
  let excludeSaved = [];
  if (cache) {
    emit({ type: "status", step: "search", message: "Checking profiles you've already paid for…" });
    try {
      excludeSaved = await cache.idsToExclude(plan);
      emit({ type: "cache", saved: await cache.size(), relevant: excludeSaved.length });
    } catch (err) {
      console.error("profile cache unavailable", err);
      emit({ type: "status", step: "search", message: "Saved profiles unavailable for this search; using PDL only." });
    }
  }
  for (const tier of buildTiers(plan)) {
    if (poolSize - records.size <= 0) break;

    if (cache && excludeSaved.length) {
      const saved = await cache.find(plan, tier, new Set(records.keys()), poolSize - records.size).catch(() => []);
      for (const p of saved) if (!records.has(p.id)) { records.set(p.id, p); fromCache.add(p.id); }
      if (saved.length) emit({ type: "search", source: "saved", label: tier.label, returned: saved.length, poolSoFar: records.size });
    }

    const need = poolSize - records.size;
    if (need > 0 && records.size < Math.min(poolSize, shortlistSize * 2)) {
      emit({ type: "status", step: "search", message: `Searching People Data Labs: ${tier.label}…` });
      const exclude = [...new Set([...records.keys(), ...excludeSaved])].slice(0, MAX_EXCLUDE_IDS);
      const query = buildQuery(plan, tier, exclude);
      const { data, total } = isDemo ? demo.search(tier, need, records) : await searchPeople(query, need);
      const fresh = data.filter((p) => p?.id && !records.has(p.id));
      for (const p of fresh) records.set(p.id, p);
      bought.push(...fresh);
      queries.push({ label: tier.label, total, returned: data.length, excluded: exclude.length, query: { ...query, bool: { ...query.bool, must_not: summarizeMustNot(query.bool.must_not) } } });
      emit({ type: "search", source: "pdl", label: tier.label, total, returned: data.length, poolSoFar: records.size });
    }
    // A healthy pool at a strict tier is better than a big pool from a loose one.
    if (records.size >= Math.min(poolSize, shortlistSize * 2)) break;
  }

  // Save what we just paid for before anything else can fail.
  if (cache && bought.length) {
    try {
      await cache.save(runId || `run-${Date.now()}`, bought);
    } catch (err) {
      console.error("failed to save profiles", err);
    }
  }
  const sourcing = { fromSaved: fromCache.size, bought: bought.length };

  if (!records.size) {
    emit({ type: "result", shortlist: [], plan, queries, stats: { screened: 0, ...sourcing, ms: Date.now() - t0 }, demo: isDemo });
    return;
  }

  // 3. Screen every candidate
  const profiles = [...records.values()].map(compactProfile);
  const batches = chunk(profiles, RANK_BATCH_SIZE);
  let done = 0;
  emit({ type: "status", step: "rank", message: `Screening ${profiles.length} candidates against your requirements…` });
  const evalBatches = await mapLimit(batches, RANK_CONCURRENCY, async (batch) => {
    const evals = isDemo ? demo.rank(plan, batch) : await rankBatch(job, plan, batch);
    done += batch.length;
    emit({ type: "status", step: "rank", message: `Screened ${done} of ${profiles.length} candidates…` });
    return evals;
  });

  const evalById = new Map(evalBatches.flat().map((e) => [e.id, e]));
  const byId = new Map(profiles.map((p) => [p.id, p]));

  // 4. Shortlist: must-haves met first, then score
  const ranked = [...evalById.values()]
    .filter((e) => byId.has(e.id))
    .sort((a, b) => Number(b.meets_must_haves) - Number(a.meets_must_haves) || b.fit_score - a.fit_score);

  const shortlist = ranked.slice(0, shortlistSize).map((e, i) => ({
    rank: i + 1,
    evaluation: e,
    profile: byId.get(e.id),
    contact: contactInfo(records.get(e.id)),
    saved: fromCache.has(e.id),
  }));

  const counts = { strong: 0, good: 0, possible: 0, weak: 0 };
  for (const s of shortlist) counts[s.evaluation.verdict]++;

  emit({
    type: "result",
    shortlist,
    plan,
    queries,
    demo: isDemo,
    stats: { screened: profiles.length, counts, ...sourcing, ms: Date.now() - t0 },
  });
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || lo));
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
