import { githubActivity } from "./github.js";
import { planSearch, rankBatch } from "./claude.js";
import { buildTiers, buildQuery, searchPeople, compactProfile, contactInfo, matchedLocation } from "./pdl.js";
import * as demo from "./demo.js";
import { effectiveWeights, scoreCandidate } from "./scoring.js";
import { buildInsights } from "./insights.js";
import { findClinicians, verifyLicense, toProfile, addPracticeSites } from "./npi.js";
import { findTexasRNs, txToProfile, verifyTexasRN } from "./rosters.js";

const RANK_BATCH_SIZE = 20;
const RANK_CONCURRENCY = 4;
// PDL rejects any array over 1,000 items in a query ("hard limit of 1000 elements"),
// so at most this many already-paid-for ids can be excluded per call. Ids already in
// this search's pool come first; the rest are saved ids with relevant titles.
const MAX_EXCLUDE_IDS = 1000;
const DEFAULT_MAX_NEW = 10;
const SAVED_POOL_MAX = 50;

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
 * The Prospectly sourcing pipeline:
 *   1. Claude reads the brief and writes a search plan (titles, skills, seniority, location...)
 *   2. We query People Data Labs, strictest first, widening only if the pool is too small
 *   3. Claude screens every profile against the brief and scores fit
 *   4. Top N by score (must-haves first) become the shortlist
 */
// Emails and phone numbers are paid unlocks (Reach out), so search results carry only links.
const linksOnly = (c) => ({ linkedin: c.linkedin, github: c.github, twitter: c.twitter, emails: [], phones: [], personalEmails: [], workEmails: [], masked: false });

export async function runSourcing(job, opts, emit, { profileCache = null, runId = null, insightsStore = null, owned = new Set(), creditLimit = Infinity, companies = null, calibration = null } = {}) {
  // Credit cap: at most this many NEW profiles are bought from PDL per search.
  // 0 = spend nothing: use only profiles already unlocked (the library).
  const maxNew = opts.maxNew === 0 ? 0 : clamp(opts.maxNew ?? DEFAULT_MAX_NEW, 1, 100);
  const shortlistSize = clamp(opts.shortlistSize ?? 10, 5, 50);
  // Enough candidates to pick a good shortlist from; past this we stop looking.
  // Saved profiles are free, so the pool can be bigger than what we buy.
  const healthy = Math.min(Math.max(shortlistSize * 2, maxNew), SAVED_POOL_MAX);
  const isDemo = process.env.DEMO_MODE === "true";
  const t0 = Date.now();

  // 1. Plan
  emit({ type: "status", step: "plan", message: "Reading your job brief and building a search strategy…" });
  const plan = isDemo ? demo.plan(job) : await planSearch(job);
  // Commute radius in miles (on-site/hybrid roles). PDL can't search by distance, so the
  // plan's list of nearby towns is filtered to this radius.
  if (plan.location) plan.location.radius = Math.max(1, Math.min(100, Number(job.radius) || 20));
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
      emit({ type: "status", step: "search", message: "Your library is unavailable for this search; unlocking new profiles only." });
    }
  }
  // Each new-to-this-account candidate costs the recruiter 1 credit, so never buy more
  // profiles than they can unlock.
  const newAllowed = Math.max(0, Math.min(maxNew, creditLimit));
  let budget = newAllowed;
  let creditsRemaining = null;
  let creditsSpent = 0;
  let matchCount = null; // people in PDL matching the strictest tier we searched
  for (const tier of buildTiers(plan)) {
    if (records.size >= healthy) break;

    if (cache && excludeSaved.length) {
      const saved = await cache.find(plan, tier, new Set(records.keys()), healthy - records.size).catch(() => []);
      for (const p of saved) if (!records.has(p.id)) { records.set(p.id, p); fromCache.add(p.id); }
      if (saved.length) emit({ type: "search", source: "saved", label: tier.label, returned: saved.length, poolSoFar: records.size });
    }

    if (budget > 0 && records.size < healthy) {
      emit({ type: "status", step: "search", message: `Searching for candidates: ${tier.label}…` });
      const exclude = [...new Set([...records.keys(), ...excludeSaved])].slice(0, MAX_EXCLUDE_IDS);
      const query = buildQuery(plan, tier, exclude);
      const { data, total, credits = {} } = isDemo ? demo.search(tier, budget, records) : await searchPeople(query, budget);
      const fresh = data.filter((p) => p?.id && !records.has(p.id)).slice(0, budget);
      // Saved with the profile, so reuse keeps it. With several job locations, each person
      // is tagged with the one they live near.
      for (const p of fresh) p._match = { tier: tier.label, location: matchedLocation(plan.location, tier.scope, p) };
      for (const p of fresh) records.set(p.id, p);
      bought.push(...fresh);
      budget -= fresh.length;
      if (credits.remaining != null) creditsRemaining = credits.remaining;
      creditsSpent += credits.spent ?? (isDemo ? 0 : fresh.length);
      if (matchCount == null && (total > 0 || fresh.length)) {
        // PDL's total leaves out saved profiles we excluded, so add those back in.
        const savedHere = cache ? await cache.count(plan, tier).catch(() => 0) : 0;
        matchCount = { total: total + savedHere, label: tier.label };
      }
      queries.push({ label: tier.label, total, returned: data.length, excluded: exclude.length, query: { ...query, bool: { ...query.bool, must_not: summarizeMustNot(query.bool.must_not) } } });
      emit({ type: "search", source: "pdl", label: tier.label, total, returned: fresh.length, poolSoFar: records.size, creditsRemaining });
    }
    // Stop widening once we have enough to choose from, or the credit budget is used
    // and there are no saved profiles to add.
    if (budget <= 0 && !excludeSaved.length) break;
  }

  // Clinical roles: the federal provider registry. Everyone found gets a license badge when
  // the registry has exactly one matching clinician, and licensed people near the job join the
  // pool (the profile data we buy is thin in healthcare). Free; never blocks the search.
  const registryIds = new Set();
  if (plan.clinical && !isDemo) {
    const cl = plan.clinical;
    const rnRole = (cl.credentials || []).some((c) => /^(rn|bsn|aprn)$/i.test(c)) || (cl.taxonomies || []).some((t) => /registered nurse/i.test(t)) || (cl.nursing_specialties || []).length > 0;
    const txCounties = (cl.counties || []).filter((c) => /^tx$/i.test(c.state)).map((c) => c.county);
    const useTexas = rnRole && txCounties.length > 0;
    const keyOf = (name, region) => `${String(name || "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim()}|${String(region || "").trim().toLowerCase()}`;
    const known = new Map();
    const addOne = (p) => {
      const k = keyOf(p.full_name.replace(/ [A-Z]\. /, " "), p.location_region);
      const dup = known.get(k);
      if (dup) { dup._license ||= p._license; return false; } // already in the pool
      known.set(k, p);
      records.set(p.id, p);
      registryIds.add(p.id);
      return true;
    };
    try {
      const what = cl.taxonomies.map((t) => t.toLowerCase()).join(", ");
      emit({ type: "status", step: "search", message: `Checking state licenses${useTexas ? " with the Texas Board of Nursing and" : " in"} the federal provider registry (${what})…` });
      // License badges for everyone already found: the federal registry, else the Texas RN roster.
      await mapLimit([...records.values()].slice(0, 60), 8, async (raw) => {
        const c = compactProfile(raw);
        const m = raw._match?.location;
        const where = /^within /i.test(c.location || "") && m?.region ? `${m.center || ""}, ${m.region}` : c.location;
        const region = String(where || "").split(",")[1] || "";
        known.set(keyOf(c.name, region), raw);
        let lic = await verifyLicense({ name: c.name, location: where }).catch(() => null);
        if (!lic && rnRole && /texas/i.test(region)) lic = await verifyTexasRN({ name: c.name }).catch(() => null);
        if (lic) raw._license = lic;
      });
      if (newAllowed > 0) {
        let want = clamp(healthy - records.size, 10, 40);
        // Nurses: the Texas board's roster first (employer, specialty, school, current license).
        if (useTexas) {
          const rows = await findTexasRNs({ counties: txCounties, specialties: cl.nursing_specialties || [], aprn: (cl.credentials || []).some((c) => /^(np|aprn|fnp|cns|cnm|crna)$/i.test(c)), limit: want + 10, exclude: new Set(records.keys()) }).catch((err) => { console.error("texas roster", err.message); return []; });
          let added = 0;
          for (const r of rows) {
            if (added >= want) break;
            if (addOne(txToProfile(r, { tier: "Licensed RN on the Texas Board of Nursing roster" }))) added++;
          }
          want -= added;
          emit({ type: "search", source: "registry", label: "registered nurses on the Texas Board of Nursing roster", returned: added, poolSoFar: records.size });
        }
        if (want > 0) {
          const found = await findClinicians(plan, { limit: want + 10, exclude: new Set(records.keys()) });
          const fromNpi = [];
          for (const { r } of found) {
            if (fromNpi.length >= want) break;
            const p = toProfile(r, { tier: `Licensed ${r.taxonomies?.find((t) => t.primary)?.desc || "clinician"} in the provider registry` });
            if (addOne(p)) fromNpi.push(p);
          }
          // Their likely workplace: the organization registered at their practice address.
          await addPracticeSites(fromNpi).catch((err) => console.error("practice sites", err.message));
          emit({ type: "search", source: "registry", label: `licensed ${what} in the federal provider registry`, returned: fromNpi.length, poolSoFar: records.size });
        }
      }
    } catch (err) {
      console.error("license registries", err.message);
    }
  }

  // Old profiles are kept but queued for a refresh (separate process, run later).
  if (cache) await cache.flagStale().catch((err) => console.error("enrichment flagging failed", err));

  // Save what we just paid for before anything else can fail.
  if (cache && bought.length) {
    try {
      await cache.save(runId || `run-${Date.now()}`, bought);
    } catch (err) {
      console.error("failed to save profiles", err);
    }
  }
  const sourcing = { fromSaved: fromCache.size, bought: bought.length, fromRegistry: registryIds.size, creditsSpent, creditsRemaining, matchCount };

  if (!records.size) {
    emit({ type: "result", shortlist: [], plan, queries, stats: { screened: 0, ...sourcing, ms: Date.now() - t0 }, demo: isDemo });
    return;
  }

  // Market insights (no credits): start now so they're ready alongside the screening.
  const insightsP = (async () => {
    let extra = [];
    if (cache) {
      // Matching profiles already in the library widen the sample for free.
      const tiers = buildTiers(plan);
      const areaTier = tiers.find((t) => t.broad && !t.domain && !t.widened) || tiers.find((t) => !t.widened) || tiers[0];
      extra = await cache.find(plan, areaTier, new Set(records.keys()), 300).catch(() => []);
    }
    return buildInsights({
      job, plan, queries, matchCount: sourcing.matchCount, store: insightsStore,
      records: [...records.values(), ...extra],
    }).then((ins) => ({ ...ins, sample: { fromSearch: records.size, fromLibrary: extra.length } }));
  })().catch((e) => { console.error("insights", e); return null; });

  // 3. Screen every candidate
  const profiles = [...records.values()].map(compactProfile);
  const batches = chunk(profiles, RANK_BATCH_SIZE);
  let done = 0;
  emit({ type: "status", step: "rank", message: `Screening ${profiles.length} candidates against your requirements…` });
  const evalBatches = await mapLimit(batches, RANK_CONCURRENCY, async (batch) => {
    const evals = isDemo ? demo.rank(plan, batch) : await rankBatch(job, plan, batch, calibration?.text || "");
    done += batch.length;
    emit({ type: "status", step: "rank", message: `Screened ${done} of ${profiles.length} candidates…` });
    return evals;
  });

  // Combine Claude's per-criterion grades using the owner's weights.
  const remote = !!(job.remote || job.arrangement === "remote" || plan.location?.remote_ok);
  const weights = effectiveWeights(opts.weights, remote);
  const evalById = new Map(evalBatches.flat().map((e) => [e.id, scoreCandidate(e, weights)]));
  const byId = new Map(profiles.map((p) => [p.id, p]));

  // 4. Shortlist by weighted score (missing must-haves already cost points).
  // Ties go to the better current-title match.
  const ranked = [...evalById.values()]
    .filter((e) => byId.has(e.id))
    .sort((a, b) => b.fit_score - a.fit_score || (b.scores?.current_title ?? 0) - (a.scores?.current_title ?? 0));

  // Candidates this account already has are free; new ones are limited to the credits
  // the recruiter set for this search (and has).
  const picked = [];
  let newCount = 0;
  for (const e of ranked) {
    if (picked.length >= shortlistSize) break;
    const isNew = !owned.has(e.id);
    if (isNew && newCount >= newAllowed) continue;
    if (isNew) newCount++;
    picked.push(e);
  }
  const shortlist = picked.map((e, i) => ({
    rank: i + 1,
    evaluation: e,
    profile: byId.get(e.id),
    contact: linksOnly(contactInfo(records.get(e.id))),
    saved: fromCache.has(e.id),
    owned: owned.has(e.id),
  }));

  // Company logos: remember every company -> website pair in this pool, then fill any job or
  // school on the shortlist that's missing its website. Never blocks the results.
  if (companies && !isDemo) {
    try {
      await companies.learn([...records.values()]);
      await Promise.all(shortlist.map((s) => companies.fill(s.profile)));
    } catch (err) {
      console.error("company directory", err);
    }
  }

  // GitHub activity for shortlisted people who have a GitHub profile (cached; never blocks results).
  if (!isDemo && process.env.GITHUB_TOKEN) {
    await Promise.all(shortlist.filter((s) => s.contact?.github).map(async (s) => {
      const g = await githubActivity(s.contact.github, insightsStore).catch(() => null);
      if (g?.found) s.github = g;
    }));
  }

  const counts = { strong: 0, good: 0, possible: 0, weak: 0 };
  for (const s of shortlist) counts[s.evaluation.verdict]++;

  // Everyone screened in this search (not just the shortlist), for the admin log.
  const shortlisted = new Set(shortlist.map((x) => x.profile.id));
  const returned = ranked.map((e, i) => {
    const p = byId.get(e.id);
    return {
      id: e.id, position: i + 1, name: p.name, title: p.title, company: p.company, location: p.location,
      source: fromCache.has(e.id) ? "saved" : registryIds.has(e.id) ? "registry" : "new", found_by: p.found_by, fit_score: e.fit_score,
      verdict: e.verdict, meets_must_haves: e.meets_must_haves, shortlisted: shortlisted.has(e.id),
      linkedin: contactInfo(records.get(e.id)).linkedin,
    };
  });

  const insights = await insightsP;

  emit({
    type: "result",
    insights,
    shortlist,
    returned,
    plan,
    queries,
    demo: isDemo,
    stats: { screened: profiles.length, counts, ...(calibration?.text ? { calibratedWith: { yes: calibration.yes, no: calibration.no } } : {}), ...sourcing, newForAccount: newCount, alreadyOwned: shortlist.length - newCount, ms: Date.now() - t0 },
    weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round(v * 100)])),
    remote,
  });
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || lo));
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
