// The federal NPI registry (NPPES): every US clinician who bills insurance, with their
// credential, specialty, state license numbers and practice location. Free and public.
// API docs: https://npiregistry.cms.hhs.gov/api-page
//
// Used two ways on clinical roles:
//   1. findClinicians(): extra candidates by specialty near the job (the profile data we buy
//      is thin in healthcare).
//   2. verifyLicense(): a license badge for candidates we already have, by name + state.

import { US_STATES } from "./places.js";
import { commuteTowns, placesOf } from "./pdl.js";

const API = "https://npiregistry.cms.hhs.gov/api/";
const STATE_ABBR = Object.fromEntries(Object.entries(US_STATES).map(([ab, name]) => [name, ab.toUpperCase()]));
const low = (s) => String(s || "").trim().toLowerCase();
const title = (s) => low(s).replace(/(^|[\s\-/(&.])([a-z])/g, (_, a, c) => a + c.toUpperCase()).replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`);
export const stateAbbr = (region) => {
  const r = low(region);
  return /^[a-z]{2}$/.test(r) && US_STATES[r] ? r.toUpperCase() : STATE_ABBR[r] || null;
};

// Roles where a clinical license matters. A quick check before asking Claude.
const CLINICAL = /\b(nurs\w*|rn|lpn|lvn|cna|aprn|np|crna|cnm|fnp|dnp|physician|doctor|md|do|hospitalist|surgeon|anesthesi\w*|psychiatr\w*|psycholog\w*|therapist|pharmac\w*|dentist|dental hygien\w*|optometr\w*|podiatr\w*|chiropract\w*|radiolog\w*|sonograph\w*|respiratory|phlebotom\w*|paramedic|emt|midwi\w*|dietitian|audiolog\w*|clinician|clinical|physical therap\w*|occupational therap\w*|speech[- ]language|pa-c|physician assistant|icu|er nurse|medical assistant)\b/i;
export const looksClinical = (job = {}) => CLINICAL.test(`${job.title || ""} ${String(job.description || "").slice(0, 3000)} ${job.mustHaves || ""}`);

async function query(params, timeout = 9000) {
  const url = `${API}?${new URLSearchParams({ version: "2.1", enumeration_type: "NPI-1", limit: "200", ...params })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`npi registry ${res.status}`);
  const d = await res.json();
  if (d.Errors?.length) throw new Error(`npi registry: ${d.Errors.map((e) => e.description).join("; ")}`);
  return d.results || [];
}

// Where they practise: the first practice location, else the "location" address.
function practiceOf(r) {
  const a = (r.practiceLocations || [])[0] || (r.addresses || []).find((x) => x.address_purpose === "LOCATION") || {};
  const phone = a.telephone_number || null;
  return { address: [a.address_1, a.address_2].filter(Boolean).map(title).join(", ") || null, city: a.city ? title(a.city) : null, state: a.state || null, zip: String(a.postal_code || "").slice(0, 5) || null, phone };
}

// The license badge data from one registry record.
export function licenseOf(r) {
  const tax = r.taxonomies || [];
  const primary = tax.find((t) => t.primary) || tax[0] || {};
  return {
    source: "npi",
    npi: String(r.number),
    credential: (r.basic?.credential || "").replace(/\./g, "").trim() || null,
    specialty: primary.desc || null,
    licenses: tax.filter((t) => t.license && t.state).map((t) => ({ state: t.state, number: t.license, specialty: t.desc })).slice(0, 4),
    practice: practiceOf(r),
    since: r.basic?.enumeration_date || null,
    active: r.basic?.status === "A",
    url: `https://npiregistry.cms.hhs.gov/provider-view/${r.number}`,
  };
}

// A registry record in the same shape as a bought profile, so search, screening, projects and
// sharing treat it like any other candidate.
export function toProfile(r, match = null) {
  const lic = licenseOf(r);
  const b = r.basic || {};
  const name = [b.first_name, b.middle_name ? b.middle_name[0] : null, b.last_name].filter(Boolean).map(title).join(" ").replace(/ ([A-Z])( |$)/, " $1. ");
  const region = lic.practice.state ? US_STATES[low(lic.practice.state)] : null;
  const city = low(lic.practice.city);
  const licText = lic.licenses.map((l) => `${l.state} ${l.specialty ? `(${l.specialty})` : ""}`.trim()).join(", ");
  return {
    id: `npi-${lic.npi}`,
    full_name: name.trim(),
    job_title: lic.specialty,
    headline: [lic.credential, lic.specialty].filter(Boolean).join(" · "),
    location_name: city && region ? title(`${city}, ${region}, united states`) : region ? title(`${region}, united states`) : null,
    location_locality: city || null,
    location_region: region,
    location_country: "united states",
    summary: `Licensed clinician in the federal provider registry${lic.credential ? ` (${lic.credential})` : ""}. Licenses: ${licText || "not listed"}.${lic.practice.city ? ` Practices in ${lic.practice.city}, ${lic.practice.state}.` : ""}${lic.since ? ` In the registry since ${lic.since.slice(0, 4)}.` : ""} No work history on file.`,
    skills: [...new Set((r.taxonomies || []).map((t) => t.desc).filter(Boolean))].slice(0, 6),
    experience: [],
    education: [],
    _license: lic,
    _match: match,
  };
}

async function mapLimit(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(() => null); }
  }));
  return out;
}

// Clinicians with one of these specialties near any of the job's locations. Searches the
// commute towns of each office (nearest first), or the whole state for a state-wide location.
// Returns registry records, nearest towns first, at most `limit`.
export async function findClinicians(plan, { limit = 40, exclude = new Set() } = {}) {
  const taxonomies = (plan.clinical?.taxonomies || []).slice(0, 3);
  if (!taxonomies.length) return [];
  const loc = plan.location || {};
  const jobs = [];
  for (const place of placesOf(loc)) {
    const st = stateAbbr(place.region);
    if (!st) continue;
    if (place.locality && !loc.remote_ok) {
      const towns = commuteTowns(place);
      // Nearest towns first: the job's own city, then the closest neighbours.
      const near = [{ locality: place.locality, region: place.region, miles: 0 }, ...(place.nearby || []).filter((n) => Number(n.miles) <= (loc.radius ?? 20)).sort((a, b) => a.miles - b.miles)];
      const seen = new Set();
      for (const n of near) {
        const k = `${low(n.locality)}|${low(n.region)}`;
        if (seen.has(k) || seen.size >= 8) continue;
        seen.add(k);
        const s = stateAbbr(n.region);
        if (!s) continue;
        const ok = (p) => towns.get(low(US_STATES[low(p.state)] || ""))?.has(low(p.city));
        // The registry lists people A to Z, 200 at a time: take a few pages of the main city so
        // the pick isn't all early-alphabet surnames.
        for (const skip of seen.size === 1 ? ["0", "200", "400"] : ["0"]) jobs.push({ params: { city: n.locality, state: s, skip }, ok, place, miles: n.miles });
      }
    } else {
      for (const skip of ["0", "400", "800"]) jobs.push({ params: { state: st, skip }, ok: (p) => p.state === st, place, miles: 999 });
    }
  }
  const tasks = jobs.flatMap((j) => taxonomies.map((t) => ({ ...j, params: { ...j.params, taxonomy_description: t } })));
  const results = await mapLimit(tasks.slice(0, 36), 6, async (t) => (await query(t.params)).map((r) => ({ r, t })));
  const out = new Map();
  // Nearest towns first; within a town, a stable shuffle (not A to Z).
  const mix = (n) => { let h = 2166136261; for (const c of String(n)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  const bucket = (m) => (m <= 2 ? 0 : m <= 10 ? 1 : m <= 25 ? 2 : 3);
  for (const { r, t } of results.flat().filter(Boolean).sort((a, b) => bucket(a.t.miles) - bucket(b.t.miles) || mix(a.r.number) - mix(b.r.number))) {
    const id = `npi-${r.number}`;
    if (out.has(id) || exclude.has(id) || r.basic?.status !== "A") continue;
    const p = practiceOf(r);
    if (!t.ok(p)) continue; // matched only on a mailing address elsewhere
    out.set(id, { r, place: t.place });
    if (out.size >= limit) break;
  }
  return [...out.values()];
}

// The registry record for a candidate we already have, if exactly one clinician with their
// name practises or is licensed in their state (and, when several do, in their city).
export async function verifyLicense(profile) {
  const parts = String(profile.name || "").replace(/,.*$/, "").replace(/\b(dr|mr|mrs|ms|jr|sr|ii|iii)\.?\b/gi, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const st = stateAbbr(String(profile.location || "").split(",")[1]) || stateAbbr(String(profile.location || "").split(",")[0]);
  if (!st) return null;
  const rows = await query({ first_name: parts[0], last_name: parts[parts.length - 1], limit: "20" }, 6000);
  const inState = rows.filter((r) => practiceOf(r).state === st || (r.taxonomies || []).some((t) => t.state === st));
  let pick = inState.length === 1 ? inState[0] : null;
  if (!pick && inState.length > 1) {
    const city = low(String(profile.location || "").split(",")[0]);
    const inCity = inState.filter((r) => low(practiceOf(r).city) === city);
    if (inCity.length === 1) pick = inCity[0];
  }
  return pick ? licenseOf(pick) : null;
}

// ---- Practice site: the organization registered at a clinician's practice address ----------
// The registry doesn't say who employs someone, but hospitals and practices register their own
// addresses. Matching the street address (and suite or floor when given) to those gives the
// likely workplace. Only set when one organization clearly fits.
const STREET = [[/\bSTREET\b/g, "ST"], [/\bAVENUE\b/g, "AVE"], [/\bROAD\b/g, "RD"], [/\bBOULEVARD\b/g, "BLVD"], [/\bDRIVE\b/g, "DR"], [/\bPLACE\b/g, "PL"], [/\bLANE\b/g, "LN"], [/\bPARKWAY\b/g, "PKWY"], [/\bHIGHWAY\b/g, "HWY"], [/\bSUITE\b/g, "STE"], [/\bFLOOR\b/g, "FL"]];
function splitAddress(a) {
  let s = ` ${String(a || "").toUpperCase().replace(/[.]/g, "")} `;
  for (const [re, to] of STREET) s = s.replace(re, to);
  s = s.trim().replace(/\s+/g, " ");
  // "725 ALBANY ST, FL 6" / "725 ALBANY ST # 56" / "725 ALBANY ST STE 8B"
  const m = s.match(/^(\d+[A-Z]?)\s+([^,#]*?)(?:\s+(?:STE|FL|UNIT|RM|BLDG|#)\b.*|\s*[,#].*)?$/);
  if (!m) return null;
  const unit = (s.match(/\b(?:STE|FL|UNIT|RM|#)\s*([A-Z0-9-]+)/) || [])[1] || null;
  return { key: `${m[1]} ${m[2].trim()}`, unit };
}
const SUFFIX = /,?\s+(CORPORATION|CORP|INCORPORATED|INC|LLC|L L C|PLLC|PC|P C|PA|LLP|LTD|CO)\.?$/i;
const cleanOrg = (n) => title(String(n || "").replace(/^THE\s+/i, "").replace(SUFFIX, "").replace(SUFFIX, "")).replace(/\bOf\b/g, "of").replace(/\bAnd\b/g, "and").trim();

const zipCache = new Map(); // zip -> Promise<orgs>, kept for the life of the function instance
function orgsInZip(zip) {
  if (!zipCache.has(zip)) {
    zipCache.set(zip, (async () => {
      const out = [];
      for (const skip of ["0", "200", "400"]) {
        const rows = await query({ enumeration_type: "NPI-2", postal_code: zip, skip }, 8000).catch(() => []);
        out.push(...rows);
        if (rows.length < 200) break;
      }
      return out.flatMap((r) => [...(r.addresses || []).filter((a) => a.address_purpose === "LOCATION"), ...(r.practiceLocations || [])]
        .map((a) => ({ a: splitAddress(a.address_1), name: r.basic?.parent_organization_legal_business_name || r.basic?.organization_name, tax: (r.taxonomies || []).find((t) => t.primary)?.desc || "" }))
        .filter((x) => x.a && x.name));
    })());
    if (zipCache.size > 500) zipCache.delete(zipCache.keys().next().value);
  }
  return zipCache.get(zip);
}

export async function practiceSite(lic) {
  const pr = lic?.practice || {};
  const zip = String(pr.zip || "").slice(0, 5);
  const me = splitAddress(pr.address);
  if (!/^\d{5}$/.test(zip) || !me) return null;
  const here = (await orgsInZip(zip)).filter((o) => o.a.key === me.key);
  if (!here.length) return null;
  const spec = new Set(low(lic.specialty).split(/[^a-z]+/).filter((w) => w.length > 3));
  const score = (o) => (me.unit && o.a.unit === me.unit ? 6 : 0)
    + (/hospital/i.test(o.tax) ? 3 : 0)
    + (/hospital|medical center|health|clinic|physicians|medical group/i.test(o.name) ? 2 : 0)
    + (low(o.tax).split(/[^a-z]+/).some((w) => spec.has(w)) ? 1 : 0)
    - (/pharmacy|laboratory|supplier|equipment|ambulance|transportation/i.test(o.tax) ? 4 : 0);
  // Spelling variants of one organization ("Brigham & Womens Hospital, Inc", "Brigham and
  // Women's Hospital") count as one; the one registered most often at this address wins ties.
  const keyOf = (n) => low(n).replace(/\band\b/g, "&").replace(/'s\b/g, "s").replace(/\b(inc|llc|pc|corp|corporation|the)\b/g, "").replace(/[^a-z&]+/g, "");
  const groups = new Map();
  for (const o of here) {
    const n = cleanOrg(o.name), k = keyOf(n);
    const g = groups.get(k) || { score: -99, count: 0, names: new Map() };
    g.score = Math.max(g.score, score(o));
    g.count++;
    g.names.set(n, (g.names.get(n) || 0) + 1);
    groups.set(k, g);
  }
  const ranked = [...groups.values()].sort((a, b) => b.score - a.score || b.count - a.count);
  if (process.env.NPI_DEBUG) console.log(pr.address, ranked.slice(0, 4).map((g) => [[...g.names.keys()][0], g.score, g.count]));
  const [top, next] = ranked;
  if (top.score < -1) return null;
  if (next && (top.score < 2 || (top.score === next.score && next.count >= top.count * 0.75))) return null; // no clear fit
  // The most common spelling, preferring one with an apostrophe ("Children's").
  return [...top.names.entries()].sort((a, b) => b[1] - a[1] || (b[0].includes("'") ? 1 : 0) - (a[0].includes("'") ? 1 : 0))[0][0];
}

// Fill in the practice site for registry candidates (as their likely company).
export async function addPracticeSites(profiles) {
  await mapLimit(profiles, 6, async (p) => {
    const site = await practiceSite(p._license).catch(() => null);
    if (!site) return;
    p._license.practice.site = site;
    p.job_company_name = site;
  });
}
