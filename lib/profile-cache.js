// The shared Next Hustle talent library: every PDL profile we've ever paid for, used by
// all accounts so the same person is never bought twice. Users never see this directly.
//
// Layout in the key/value store (Netlify Blobs when deployed, a local folder in dev):
//   p/<pdl id>     the full raw PDL record, fetched only for candidates we will screen
//   idx/<run id>   small search-index entries for every profile bought in one run
//
// Each run writes its own idx/ key, so concurrent searches never overwrite each
// other, and a search only downloads the small index entries, not every full profile.

import { placesOf } from "./pdl.js";

const str = (v) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null);
const arr = (v) => (Array.isArray(v) ? v : []);
const norm = (s) => ` ${String(s || "").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim()} `;

// What we need to decide locally whether a saved profile fits a search tier.
// Home location is often masked on lower PDL plans (returned as `true`), so we also
// keep the current job's location, parsed into city / region / country.
export function indexEntry(p, fetchedAt = Date.now()) {
  const current = arr(p.experience).find((e) => e?.is_primary) || arr(p.experience).find((e) => !e?.end_date);
  const jobLoc = typeof arr(current?.location_names)[0] === "string" ? current.location_names[0] : null;
  const [jl, jr, ...rest] = jobLoc ? jobLoc.split(",").map((s) => s.trim().toLowerCase()) : [];
  const v = p._match?.location || {}; // home location proven by the PDL search filter
  return {
    id: p.id,
    t: str(p.job_title),
    co: str(p.job_company_name),
    y: typeof p.inferred_years_experience === "number" ? p.inferred_years_experience : null,
    // Verified by a commute-radius search: lives within nr miles of nc.
    nc: str(v.center), nr: typeof v.radius === "number" ? v.radius : null,
    l: str(p.location_locality) || str(v.locality) || jl || null,
    m: str(p.location_metro) || str(v.metro),
    r: str(p.location_region) || str(v.region) || jr || null,
    c: str(p.location_country) || str(v.country) || (rest.length ? rest[rest.length - 1] : null),
    // Employers (current and past) and industries, for domain tiers.
    cos: [...new Set([str(p.job_company_name), ...arr(p.experience).map((e) => str(e?.company?.name))].filter(Boolean))],
    ind: [...new Set([str(p.industry), str(p.job_company_industry)].filter(Boolean))],
    f: fetchedAt,
  };
}

function titleMatches(entry, plan, broad) {
  if (!entry.t) return false;
  const t = norm(entry.t);
  const phrases = broad ? [...plan.title_variants, ...plan.title_keywords] : plan.title_variants;
  return phrases.some((p) => t.includes(norm(p)));
}

// Near any of the job's locations.
function locationMatches(e, loc, scope) {
  if (!loc || !scope) return true;
  const places = placesOf(loc);
  return places.length ? places.some((pl) => placeMatches(e, pl, scope)) : true;
}

function placeMatches(e, loc, scope) {
  const eq = (a, b) => a && b && a === b.toLowerCase();
  const center = loc.locality?.toLowerCase();
  const radius = loc.radius ?? 20;
  const nearTown = (maxMiles) =>
    (eq(e.l, loc.locality) && eq(e.r, loc.region)) ||
    (loc.nearby || []).some((n) => n.miles <= maxMiles && eq(e.l, n.locality) && eq(e.r, n.region));
  if (scope === "commute") {
    if (loc.locality) return nearTown(radius) || (e.nc === center && e.nr != null && e.nr <= radius);
    scope = "metro";
  }
  if (scope === "metro" || scope === "local") {
    if (loc.metro || loc.locality) return eq(e.m, loc.metro) || nearTown(Infinity) || e.nc === center;
    scope = "region";
  }
  if (scope === "region") {
    if (loc.region) return eq(e.r, loc.region);
    scope = "country";
  }
  return loc.country ? eq(e.c, loc.country) : true;
}

function domainMatches(e, plan) {
  const companies = new Set((plan.domain?.companies || []).map((c) => c.toLowerCase().trim()));
  const industries = new Set((plan.domain?.industries || []).map((c) => c.toLowerCase().trim()));
  // Saved before employers were indexed: we can't tell, so leave them to non-domain tiers.
  if (!e.cos) return false;
  return e.cos.some((c) => companies.has(c)) || (e.ind || []).some((i) => industries.has(i));
}

// Local approximation of the PDL query built by buildQuery() for a tier.
export function matchesTier(e, plan, tier) {
  if (!titleMatches(e, plan, tier.broad)) return false;
  if (!locationMatches(e, plan.location, tier.scope)) return false;
  if (tier.domain && !domainMatches(e, plan)) return false;
  if (tier.years && e.y != null) {
    if (plan.min_years_experience != null && e.y < plan.min_years_experience) return false;
    if (plan.max_years_experience != null && e.y > plan.max_years_experience) return false;
  }
  const t = norm(e.t);
  if (plan.exclude_titles.some((x) => t.includes(norm(x)))) return false;
  if (e.co && plan.exclude_companies.some((x) => x.toLowerCase() === e.co)) return false;
  return true;
}

// Profiles older than this are still used (and never bought again) but are flagged in the
// separate "enrichment-needed" store, for a later job that refreshes them.
const ENRICH_AFTER_DAYS = Number(process.env.PROFILE_ENRICH_AFTER_DAYS) || 365;
const ENRICH_FLAGS_PER_RUN = 500;

export function createProfileCache(store, enrichStore = null) {
  let index = null; // id -> entry

  async function loadIndex() {
    if (index) return index;
    index = new Map();
    const { blobs } = await store.list({ prefix: "idx/" });
    await mapLimit(blobs, 16, async ({ key }) => {
      const entries = await store.get(key, { type: "json" }).catch(() => null);
      for (const e of arr(entries)) {
        if (!e?.id) continue; // kept forever: a profile is never bought twice
        const prev = index.get(e.id);
        if (!prev || prev.f < e.f) index.set(e.id, e);
      }
    });
    return index;
  }

  return {
    // Record profiles due for a refresh in the enrichment-needed store (once each).
    async flagStale() {
      if (!enrichStore) return 0;
      const cutoff = Date.now() - ENRICH_AFTER_DAYS * 864e5;
      const stale = [...(await loadIndex()).values()].filter((e) => e.f < cutoff);
      if (!stale.length) return 0;
      const { blobs } = await enrichStore.list();
      const flagged = new Set(blobs.map((b) => b.key));
      const todo = stale.filter((e) => !flagged.has(e.id)).slice(0, ENRICH_FLAGS_PER_RUN);
      await mapLimit(todo, 16, (e) => enrichStore.setJSON(e.id, { id: e.id, fetchedAt: e.f, flaggedAt: Date.now(), reason: `Older than ${ENRICH_AFTER_DAYS} days` }));
      return todo.length;
    },

    async size() {
      return (await loadIndex()).size;
    },

    // Saved profiles that fit this tier, skipping ids already in the pool.
    async find(plan, tier, excludeIds, limit) {
      const idx = await loadIndex();
      const hits = [];
      for (const e of idx.values()) {
        if (hits.length >= limit) break;
        if (!excludeIds.has(e.id) && matchesTier(e, plan, tier)) hits.push(e.id);
      }
      const records = await mapLimit(hits, 16, (id) => store.get(`p/${id}`, { type: "json" }).catch(() => null));
      return records.filter(Boolean);
    },

    // How many saved profiles fit this tier (used to report the full match count,
    // because PDL's total leaves out the saved ids we excluded).
    async count(plan, tier) {
      let n = 0;
      for (const e of (await loadIndex()).values()) if (matchesTier(e, plan, tier)) n++;
      return n;
    },

    // Saved ids PDL might return for this plan. We send these to PDL as exclusions so
    // we never pay for the same person twice. Matching on title alone (not location or
    // years) keeps it a safe superset without sending every saved id on every call.
    async idsToExclude(plan) {
      const idx = await loadIndex();
      const out = [];
      for (const e of idx.values()) if (titleMatches(e, plan, true)) out.push(e.id);
      return out;
    },

    async save(runId, records) {
      if (!records.length) return;
      const now = Date.now();
      await mapLimit(records, 16, (p) => store.setJSON(`p/${p.id}`, p));
      const entries = records.map((p) => indexEntry(p, now));
      await store.setJSON(`idx/${runId}`, entries);
      if (index) for (const e of entries) index.set(e.id, e);
    },
  };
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
