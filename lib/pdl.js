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

// Towns within the commute radius, grouped by state.
export function commuteTowns(loc = {}) {
  const radius = loc.radius ?? 20;
  const byRegion = new Map();
  const add = (town, region) => {
    if (!town || !region) return;
    const r = region.toLowerCase().trim();
    if (!byRegion.has(r)) byRegion.set(r, new Set());
    byRegion.get(r).add(town.toLowerCase().trim());
  };
  add(loc.locality, loc.region);
  for (const n of loc.nearby || []) if (Number(n.miles) <= radius) add(n.locality, n.region);
  return byRegion;
}

// Every job location: the first one is the plan's own fields, extra offices are in `others`.
export function placesOf(loc) {
  if (!loc) return [];
  const { others, ...first } = loc;
  const all = [first, ...(Array.isArray(others) ? others : [])]
    .map((p) => ({ ...p, radius: loc.radius ?? p.radius ?? 20 }))
    .filter((p) => p.locality || p.metro || p.region || p.country);
  const seen = new Set();
  return all.filter((p) => {
    const k = [p.locality, p.region, p.country].map((x) => String(x || "").toLowerCase()).join("|");
    return seen.has(k) ? false : seen.add(k);
  }).slice(0, 5);
}

// The scope a place is actually searched at: a place with no city can't be searched by
// commute, so it falls back to the next wider level it has.
export function effectiveScope(place, scope) {
  const order = ["commute", "metro", "region", "country"];
  for (const s of order.slice(Math.max(0, order.indexOf(scope)))) {
    if (s === "commute" && place.locality && place.region) return s;
    if (s === "metro" && (place.metro || place.locality)) return s;
    if (s === "region" && place.region) return s;
    if (s === "country" && place.country) return s;
  }
  return null;
}

function placeClauses(place, scope) {
  const s = effectiveScope(place, scope);
  const c = [];
  if (s === "commute") {
    // PDL has no radius search, so match the towns within the radius, each in its state
    // (there are many towns called "Ambler" or "Hatfield").
    for (const [region, towns] of commuteTowns(place)) {
      c.push({ bool: { must: [{ terms: { location_locality: [...towns].slice(0, 1000) } }, { term: { location_region: region } }] } });
    }
  } else if (s === "metro") {
    if (place.metro) c.push({ term: { location_metro: place.metro.toLowerCase() } });
    if (place.locality) c.push({ term: { location_locality: place.locality.toLowerCase() } });
  } else if (s === "region") {
    c.push({ term: { location_region: place.region.toLowerCase() } });
  } else if (s === "country") {
    c.push({ term: { location_country: place.country.toLowerCase() } });
  }
  return c;
}

// Matches people near ANY of the job's locations, each at the same level (all commute
// areas first, then all metros, then all states...).
function locationClause(loc, scope) {
  const seen = new Set();
  const c = [];
  for (const place of placesOf(loc)) {
    for (const cl of placeClauses(place, scope)) {
      const k = JSON.stringify(cl);
      if (!seen.has(k)) { seen.add(k); c.push(cl); }
    }
  }
  return c.length ? anyOf(c) : null;
}

// Title-case place names, keeping state/country abbreviations upper case ("Austin, TX").
const titleCase = (s) =>
  String(s).replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/(,\s*)([A-Za-z]{2})\b(?=,|$)/g, (_, sep, ab) => sep + ab.toUpperCase());

const orList = (xs) => (xs.length <= 1 ? xs[0] || "" : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`);

// One place at one level, e.g. "within 20 mi of Austin, Texas", "Austin metro area", "Texas".
function placeLabel(place, scope, short) {
  const s = effectiveScope(place, scope);
  if (s === "commute") return short ? titleCase(place.locality) : titleCase([place.locality, place.region].filter(Boolean).join(", "));
  if (s === "metro") return `${titleCase(place.metro || place.locality)} metro area`;
  if (s === "region") return titleCase(place.region);
  if (s === "country") return titleCase(place.country);
  return null;
}

// Human-readable place a tier searches, e.g. "within 20 mi of New York, New York" or, for
// several offices, "within 20 mi of San Francisco, New York or Portland".
export function locationLabel(loc = {}, scope) {
  const places = placesOf(loc);
  if (loc.remote_ok && scope === "country") {
    const cs = [...new Set(places.map((p) => p.country).filter(Boolean))].map(titleCase);
    return cs.length ? `${orList(cs)} (remote)` : "anywhere (remote)";
  }
  if (!places.length) return "anywhere";
  const multi = places.length > 1;
  const commute = [], other = [];
  for (const p of places) {
    const l = placeLabel(p, scope, multi);
    if (!l) continue;
    (effectiveScope(p, scope) === "commute" ? commute : other).push(l);
  }
  const parts = [];
  if (commute.length) parts.push(`within ${loc.radius ?? 20} mi of ${orList([...new Set(commute)])}`);
  parts.push(...new Set(other));
  return parts.length ? (commute.length ? parts.join(", or ") : orList(parts)) : "anywhere";
}

// Does this person live in the area this place covers at this level?
function placeCovers(place, scope, p) {
  const s = effectiveScope(place, scope);
  const low = (x) => String(x || "").toLowerCase().trim();
  if (!p) return false;
  if (s === "commute") return commuteTowns(place).get(low(p.location_region))?.has(low(p.location_locality)) || false;
  if (s === "metro") return (place.metro && low(p.location_metro) === low(place.metro)) || (place.locality && low(p.location_locality) === low(place.locality));
  if (s === "region") return low(p.location_region) === low(place.region);
  if (s === "country") return low(p.location_country) === low(place.country);
  return false;
}

// What a PDL location filter proves about someone, even when your plan hides their
// home location: if PDL returned them for the commute-towns filter, they live within
// the radius. With several job locations, `profile` tells us which one they are near.
export function matchedLocation(loc = {}, scope, profile) {
  if (!scope) return null;
  const places = placesOf(loc);
  const place = (places.length > 1 && places.find((pl) => placeCovers(pl, scope, profile))) || (places.length === 1 ? places[0] : null);
  if (!place) return { scope, label: locationLabel(loc, scope), country: loc.country || null };
  const s = loc.remote_ok ? "country" : effectiveScope(place, scope) || scope;
  const label = s === "commute" ? `Within ${loc.radius ?? 20} mi of ${titleCase(place.locality || "")}` : locationLabel({ ...place, others: [], radius: loc.radius, remote_ok: loc.remote_ok }, s);
  const m = { scope: s, label, country: place.country || null };
  if (s !== "country") m.region = place.region || null;
  if (s === "commute") { m.center = place.locality || null; m.radius = loc.radius ?? 20; m.metro = place.metro || null; }
  if (s === "metro") m.metro = place.metro || null;
  return m;
}

// Industries too broad to say anything about domain experience.
const GENERIC_INDUSTRIES = new Set([
  "computer software", "software development", "internet", "information technology and services",
  "it services and it consulting", "technology, information and internet", "management consulting",
  "business consulting and services", "financial services", "marketing and advertising",
]);

export function domainTerms(plan) {
  const d = plan.domain || {};
  return {
    name: d.name || "",
    companies: uniq(d.companies).slice(0, 1000), // PDL limit: 1,000 items per array
    industries: uniq(d.industries).filter((i) => !GENERIC_INDUSTRIES.has(i)),
  };
}

// Search tiers, strictest first: we only move to the next tier if the stricter one did
// not return enough people. When the role needs domain experience, the first tiers
// require it (worked at a company in the domain, or a domain-specific industry),
// which turns thousands of generic matches into a short, relevant list.
export function buildTiers(plan) {
  const loc = plan.location || {};
  const places = placesOf(loc);
  const any = (f) => places.some(f);
  const scopes = loc.remote_ok
    ? ["country"]
    : [any((p) => p.locality) ? "commute" : null, any((p) => p.metro) ? "metro" : null, any((p) => p.region) ? "region" : null, "country"].filter(Boolean);
  const dom = domainTerms(plan);
  const hasDomain = dom.companies.length > 0 || dom.industries.length > 0;
  const dLabel = dom.name ? `${dom.name} experience` : "domain experience";
  const here = locationLabel(loc, scopes[0]);

  // No years-of-experience filter: inferred_years_experience is missing on some PDL
  // plans, and a range filter on a missing field silently matches nobody. Claude
  // judges experience from the work history instead.
  const tiers = [];
  if (hasDomain) {
    tiers.push({ label: `Exact titles + ${dLabel}, ${here}`, broad: false, domain: true, scope: scopes[0] });
    tiers.push({ label: `Broader titles + ${dLabel}, ${here}`, broad: true, domain: true, scope: scopes[0] });
  }
  tiers.push({ label: `Exact titles, ${here}`, broad: false, scope: scopes[0] });
  if (!hasDomain || !plan.domain?.required) tiers.push({ label: `Broader titles, ${here}`, broad: true, scope: scopes[0] });
  for (const s of scopes.slice(1)) {
    const where = locationLabel(loc, s);
    if (hasDomain) tiers.push({ label: `Broader titles + ${dLabel}, widened to ${where}`, broad: true, domain: true, scope: s, widened: true });
    else tiers.push({ label: `Broader titles, widened to ${where}`, broad: true, scope: s, widened: true });
  }
  return tiers;
}

function domainClause(plan) {
  const { companies, industries } = domainTerms(plan);
  const c = [];
  if (companies.length) {
    c.push({ terms: { "experience.company.name": companies } });
    c.push({ terms: { job_company_name: companies } });
  }
  if (industries.length) {
    c.push({ terms: { industry: industries } });
    c.push({ terms: { job_company_industry: industries } });
  }
  return c.length ? anyOf(c) : null;
}

export function buildQuery(plan, tier, excludeIds = []) {
  const must = [titleClause(plan, tier.broad)];
  const loc = locationClause(plan.location, tier.scope);
  if (loc) must.push(loc);
  if (tier.domain) {
    const d = domainClause(plan);
    if (d) must.push(d);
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
  // When domain experience isn't required to match, it still lifts people who have it.
  if (!tier.domain && domainTerms(plan).companies.length) should.push({ terms: { "experience.company.name": domainTerms(plan).companies } });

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
  if (!apiKey) throw new Error("Candidate search isn't set up yet: an API key is missing in the site settings.");
  const res = await fetch(PDL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": apiKey },
    body: JSON.stringify({ query, size: Math.min(Math.max(size, 1), 100), titlecase: true }),
  });
  const body = await res.json().catch(() => ({}));
  // Free with every call: credits charged and credits left on the account.
  const num = (h) => (res.headers.get(h) != null && !isNaN(Number(res.headers.get(h))) ? Number(res.headers.get(h)) : null);
  const credits = { spent: num("x-call-credits-spent"), remaining: num("x-totallimit-remaining") };
  if (res.status === 404) return { data: [], total: 0, credits }; // PDL returns 404 when nothing matches
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.type || res.statusText;
    if (res.status === 402) throw new Error("You're out of credits to unlock profiles. Add more credits, or search again to use only profiles already in your library.");
    throw new Error(`Candidate search failed (${res.status}): ${String(msg).replace(/people data labs|\bpdl\b/gi, "the data provider")}`);
  }
  // `total` is the number of matching people (minus excluded ids). It costs nothing
  // extra: PDL only charges per profile returned. (size 0 is rejected, so a count-only
  // call would still cost 1 credit; we never make one.)
  return { data: body.data || [], total: body.total ?? 0, credits };
}

// PDL plans hide some fields: instead of a value you get `true` ("exists, not in your
// plan") or `false`. Treat anything that isn't real data as missing.
const str = (v) => (typeof v === "string" && v.trim() ? v : null);
const arr = (v) => (Array.isArray(v) ? v : []);

// Home location is often masked on lower PDL plans, so fall back to where their
// current job is, then to whatever partial location fields came through.
function bestLocation(p) {
  const home = str(p.location_name) || [str(p.location_locality), str(p.location_region)].filter(Boolean).join(", ");
  if (home) return { text: home, source: "home" };
  // Hidden by the PDL plan, but the search filter proved where they live.
  if (p._match?.location?.label) return { text: p._match.location.label, source: "home (verified by search)" };
  const current = arr(p.experience).find((e) => e?.is_primary) || arr(p.experience).find((e) => !e?.end_date);
  const jobLoc = str(arr(current?.location_names)[0]);
  if (jobLoc) return { text: jobLoc, source: "current job" };
  const partial = [str(p.location_metro), str(p.location_country)].filter(Boolean).join(", ");
  if (partial) return { text: partial, source: "country only" };
  return { text: null, source: null };
}

// Some PDL plans omit inferred_years_experience; estimate it from the work history.
function yearsOfExperience(p) {
  if (typeof p.inferred_years_experience === "number") return { years: p.inferred_years_experience, estimated: false };
  const starts = arr(p.experience).map((e) => str(e?.start_date)).filter(Boolean).map((d) => Number(d.slice(0, 4))).filter((y) => y > 1950);
  if (!starts.length) return { years: null, estimated: false };
  return { years: Math.max(0, new Date().getFullYear() - Math.min(...starts)), estimated: true };
}

// "linkedin.com/company/acme" -> "https://www.linkedin.com/company/acme" (company/school pages only).
export function orgLinkedin(u) {
  const s = str(u);
  if (!s) return null;
  const m = s.match(/linkedin\.com\/(company|school|showcase)\/([^/?#\s]+)/i);
  return m ? `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}` : null;
}

// "https://www.acme.com/about" -> "acme.com" (for company logos).
export function domainOf(u) {
  const s = str(u);
  if (!s) return null;
  const d = s.replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").split(/[/?#:]/)[0].toLowerCase();
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
}

// Trim a PDL record to what a recruiter (and Claude) actually needs.
export function compactProfile(p) {
  const trim = (s, n) => (s = str(s)) && (s.length > n ? s.slice(0, n) + "…" : s);
  const exp = arr(p.experience)
    .slice()
    .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || String(b.start_date || "").localeCompare(String(a.start_date || "")))
    .slice(0, 8)
    .map((e) => ({
      title: str(e.title?.name),
      company: str(e.company?.name),
      company_domain: domainOf(e.company?.website),
      company_linkedin: orgLinkedin(e.company?.linkedin_url),
      company_size: str(e.company?.size),
      industry: str(e.company?.industry),
      location: str(arr(e.location_names)[0]),
      start: str(e.start_date),
      end: str(e.end_date) || (e.is_primary ? "present" : null),
      summary: trim(e.summary, 400) || null,
    }));
  const edu = arr(p.education).slice(0, 4).map((e) => ({
    school: str(e.school?.name),
    school_domain: domainOf(e.school?.website),
    school_linkedin: orgLinkedin(e.school?.linkedin_url),
    degrees: arr(e.degrees).filter(str),
    majors: arr(e.majors).filter(str),
    end: str(e.end_date),
  }));
  const loc = bestLocation(p);
  const yrs = yearsOfExperience(p);
  return {
    id: p.id,
    name: str(p.full_name) || [str(p.first_name), str(p.last_name)].filter(Boolean).join(" ") || "Unknown",
    headline: str(p.headline),
    title: str(p.job_title),
    company: str(p.job_company_name),
    company_linkedin: orgLinkedin(p.job_company_linkedin_url) || exp.find((e) => e.company && e.company === str(p.job_company_name))?.company_linkedin || null,
    company_domain: domainOf(p.job_company_website) || exp.find((e) => e.company && e.company === str(p.job_company_name))?.company_domain || null,
    company_industry: str(p.job_company_industry) || str(p.industry),
    company_size: str(p.job_company_size),
    job_start: str(p.job_start_date),
    seniority: arr(p.job_title_levels).filter(str),
    location: loc.text,
    location_source: loc.source,
    years_experience: yrs.years,
    years_estimated: yrs.estimated,
    found_by: p._match?.tier || null,
    license: p._license || null,
    summary: trim(p.summary, 600) || null,
    skills: arr(p.skills).filter(str).slice(0, 40),
    experience: exp,
    education: edu,
  };
}

// Contact + links are shown in the UI but not sent to Claude.
export function contactInfo(p) {
  // Recruiters reach out on personal channels, not someone's current work inbox, so personal
  // emails and mobile numbers are kept apart from work emails.
  const personal = [];
  const work = [];
  const add = (list, e) => { const v = (str(e) || str(e?.address) || "").toLowerCase(); if (v && !personal.includes(v) && !work.includes(v)) list.push(v); };
  add(personal, p.recommended_personal_email);
  arr(p.personal_emails).forEach((e) => add(personal, e));
  add(work, p.work_email);
  for (const e of arr(p.emails)) add(/professional/i.test(e?.type || "") ? work : personal, e);
  const phones = [];
  const addP = (n) => { const v = str(n); if (v && !phones.includes(v)) phones.push(v); };
  addP(p.mobile_phone);
  arr(p.phone_numbers).forEach(addP);
  const fix = (u) => (str(u) ? (u.startsWith("http") ? u : `https://${u}`) : null);
  return {
    linkedin: fix(p.linkedin_url),
    github: fix(p.github_url),
    twitter: fix(p.twitter_url),
    personalEmails: personal.slice(0, 3),
    workEmails: work.slice(0, 2),
    emails: [...personal, ...work].slice(0, 4), // personal first
    phones: phones.slice(0, 2),
    masked: p.emails === true || p.phone_numbers === true || p.mobile_phone === true || p.work_email === true || p.personal_emails === true,
  };
}
