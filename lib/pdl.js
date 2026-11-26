// People Data Labs Person Search client + query builder.
// Docs: https://docs.peopledatalabs.com/docs/search-api

const PDL_URL = "https://api.peopledatalabs.com/v5/person/search";

const uniq = (arr) => [...new Set((arr || []).map((s) => String(s).toLowerCase().trim()).filter(Boolean))];

function anyOf(clauses) {
  return clauses.length === 1 ? clauses[0] : { bool: { should: clauses } };
}

function titleClause(plan, broad) {
  const phrases = uniq(broad ? [...plan.title_variants, ...plan.title_keywords] : plan.title_variants);
  return anyOf(phrases.map((t) => ({ match_phrase: { job_title: t } })));
}

function locationClause(loc, scope) {
  if (!loc) return null;
  const c = [];
  if (scope === "local") {
    if (loc.locality) c.push({ term: { location_locality: loc.locality.toLowerCase() } });
    if (loc.metro) c.push({ term: { location_metro: loc.metro.toLowerCase() } });
    if (!c.length) return locationClause(loc, "region");
  } else if (scope === "region") {
    if (loc.region) c.push({ term: { location_region: loc.region.toLowerCase() } });
    if (!c.length) return locationClause(loc, "country");
  } else if (scope === "country") {
    if (loc.country) c.push({ term: { location_country: loc.country.toLowerCase() } });
  }
  return c.length ? anyOf(c) : null;
}

// Search tiers, strictest first. We only move to the next tier if the
// stricter one did not return enough people.
export function buildTiers(plan) {
  const loc = plan.location || {};
  const hasLocal = loc.locality || loc.metro;
  const scopes = loc.remote_ok
    ? ["country"]
    : [hasLocal ? "local" : null, loc.region ? "region" : null, "country"].filter(Boolean);

  const tiers = [
    { label: "Exact titles, target location, experience range", broad: false, years: true, scope: scopes[0] },
    { label: "Broader titles, target location", broad: true, years: false, scope: scopes[0] },
  ];
  for (const s of scopes.slice(1)) {
    tiers.push({ label: `Broader titles, widened to ${s === "region" ? loc.region : loc.country}`, broad: true, years: false, scope: s });
  }
  return tiers;
}

export function buildQuery(plan, tier, excludeIds = []) {
  const must = [titleClause(plan, tier.broad)];
  const loc = locationClause(plan.location, tier.scope);
  if (loc) must.push(loc);

  if (tier.years && (plan.min_years_experience != null || plan.max_years_experience != null)) {
    const range = {};
    if (plan.min_years_experience != null) range.gte = plan.min_years_experience;
    if (plan.max_years_experience != null) range.lte = plan.max_years_experience;
    must.push({ range: { inferred_years_experience: range } });
  }

  // Ranking signals: these do not filter, they push better matches to the top
  // of PDL's results so the pool we pay for is higher quality.
  const should = [];
  const mustSkills = uniq(plan.must_have_skills);
  const niceSkills = uniq(plan.nice_to_have_skills);
  for (const s of mustSkills) should.push({ term: { skills: s } });
  if (niceSkills.length) should.push({ terms: { skills: niceSkills } });
  if (plan.seniority_levels?.length) should.push({ terms: { job_title_levels: plan.seniority_levels } });
  if (plan.industries?.length) should.push({ terms: { industry: uniq(plan.industries) } });

  const must_not = [];
  for (const t of uniq(plan.exclude_titles)) must_not.push({ match_phrase: { job_title: t } });
  const exCos = uniq(plan.exclude_companies);
  if (exCos.length) must_not.push({ terms: { job_company_name: exCos } });
  if (excludeIds.length) must_not.push({ terms: { id: excludeIds } });

  const bool = { must };
  if (should.length) bool.should = should;
  if (must_not.length) bool.must_not = must_not;
  return { bool };
}

export async function searchPeople(query, size) {
  const apiKey = process.env.PDL_API_KEY;
  if (!apiKey) throw new Error("PDL_API_KEY is not set. Add it to your .env file.");
  const res = await fetch(PDL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": apiKey },
    body: JSON.stringify({ query, size: Math.min(Math.max(size, 1), 100), titlecase: true }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 404) return { data: [], total: 0 }; // PDL returns 404 when nothing matches
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.type || res.statusText;
    throw new Error(`People Data Labs error ${res.status}: ${msg}`);
  }
  return { data: body.data || [], total: body.total ?? 0 };
}

// Trim a PDL record to what a recruiter (and Claude) actually needs.
export function compactProfile(p) {
  const trim = (s, n) => (s && s.length > n ? s.slice(0, n) + "…" : s || null);
  const exp = (p.experience || [])
    .slice()
    .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || String(b.start_date || "").localeCompare(String(a.start_date || "")))
    .slice(0, 8)
    .map((e) => ({
      title: e.title?.name || null,
      company: e.company?.name || null,
      company_size: e.company?.size || null,
      industry: e.company?.industry || null,
      start: e.start_date || null,
      end: e.end_date || (e.is_primary ? "present" : null),
      summary: trim(e.summary, 400),
    }));
  const edu = (p.education || []).slice(0, 4).map((e) => ({
    school: e.school?.name || null,
    degrees: e.degrees || [],
    majors: e.majors || [],
    end: e.end_date || null,
  }));
  return {
    id: p.id,
    name: p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "Unknown",
    headline: p.headline || null,
    title: p.job_title || null,
    company: p.job_company_name || null,
    company_industry: p.job_company_industry || p.industry || null,
    company_size: p.job_company_size || null,
    job_start: p.job_start_date || null,
    seniority: p.job_title_levels || [],
    location: p.location_name || [p.location_locality, p.location_region, p.location_country].filter(Boolean).join(", ") || null,
    years_experience: p.inferred_years_experience ?? null,
    summary: trim(p.summary, 600),
    skills: (p.skills || []).slice(0, 40),
    experience: exp,
    education: edu,
  };
}

// Contact + links are shown in the UI but not sent to Claude.
export function contactInfo(p) {
  const emails = Array.isArray(p.emails) ? p.emails.map((e) => (typeof e === "string" ? e : e.address)).filter(Boolean) : [];
  if (typeof p.work_email === "string" && !emails.includes(p.work_email)) emails.unshift(p.work_email);
  const phones = Array.isArray(p.phone_numbers) ? p.phone_numbers.filter((x) => typeof x === "string") : [];
  const fix = (u) => (u && typeof u === "string" ? (u.startsWith("http") ? u : `https://${u}`) : null);
  return {
    linkedin: fix(p.linkedin_url),
    github: fix(p.github_url),
    twitter: fix(p.twitter_url),
    emails: emails.slice(0, 3),
    phones: phones.slice(0, 2),
  };
}
