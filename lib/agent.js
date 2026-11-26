import { planSearch, rankBatch } from "./claude.js";
import { buildTiers, buildQuery, searchPeople, compactProfile, contactInfo } from "./pdl.js";
import * as demo from "./demo.js";

const RANK_BATCH_SIZE = 20;
const RANK_CONCURRENCY = 4;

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
export async function runSourcing(job, opts, emit) {
  const poolSize = clamp(opts.poolSize ?? 60, 20, 100);
  const shortlistSize = clamp(opts.shortlistSize ?? 20, 5, 50);
  const isDemo = process.env.DEMO_MODE === "true";
  const t0 = Date.now();

  // 1. Plan
  emit({ type: "status", step: "plan", message: "Reading your job brief and building a search strategy…" });
  const plan = isDemo ? demo.plan(job) : await planSearch(job);
  emit({ type: "plan", plan });

  // 2. Search PDL with progressive widening
  const records = new Map();
  const queries = [];
  for (const tier of buildTiers(plan)) {
    const need = poolSize - records.size;
    if (need <= 0) break;
    emit({ type: "status", step: "search", message: `Searching People Data Labs: ${tier.label}…` });
    const query = buildQuery(plan, tier, [...records.keys()]);
    const { data, total } = isDemo ? demo.search(tier, need, records) : await searchPeople(query, need);
    for (const p of data) if (p?.id && !records.has(p.id)) records.set(p.id, p);
    queries.push({ label: tier.label, total, returned: data.length, query });
    emit({ type: "search", label: tier.label, total, returned: data.length, poolSoFar: records.size });
    // A healthy pool at a strict tier is better than a big pool from a loose one.
    if (records.size >= Math.min(poolSize, shortlistSize * 2)) break;
  }

  if (!records.size) {
    emit({ type: "result", shortlist: [], plan, queries, stats: { screened: 0, ms: Date.now() - t0 }, demo: isDemo });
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
  }));

  const counts = { strong: 0, good: 0, possible: 0, weak: 0 };
  for (const s of shortlist) counts[s.evaluation.verdict]++;

  emit({
    type: "result",
    shortlist,
    plan,
    queries,
    demo: isDemo,
    stats: { screened: profiles.length, counts, ms: Date.now() - t0 },
  });
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || lo));
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
