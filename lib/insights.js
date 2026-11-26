// Market insights for a search, built without spending credits:
//   - market size: the match totals PDL already returned with this search's paid calls
//   - title market: free autocomplete counts for the search's titles
//   - talent profile: aggregated from profiles already unlocked (this search's pool plus
//     every matching profile in the library)
//   - salary: BLS OEWS (free government data) when BLS_API_KEY is set; otherwise a
//     clearly labeled Claude estimate
import { z } from "zod";
import { extractStructured } from "./claude.js";
import { suggest } from "./suggest.js";

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const arr = (v) => (Array.isArray(v) ? v : []);
const YEAR_MS = 365.25 * 864e5;
const titleCase = (s) => String(s).replace(/\b[a-z]/g, (c) => c.toUpperCase());
// Profile data often title-cases acronyms ("Aws", "Sql"); show the familiar forms.
const ACRONYMS = { aws: "AWS", sql: "SQL", ai: "AI", api: "API", apis: "APIs", hr: "HR", ux: "UX", ui: "UI", crm: "CRM", saas: "SaaS",
  b2b: "B2B", seo: "SEO", ml: "ML", gcp: "GCP", etl: "ETL", kpi: "KPI", kpis: "KPIs", ios: "iOS", sap: "SAP", gaap: "GAAP", sox: "SOX",
  cpa: "CPA", hris: "HRIS", ats: "ATS", postgresql: "PostgreSQL", mysql: "MySQL", nosql: "NoSQL", javascript: "JavaScript", typescript: "TypeScript",
  github: "GitHub", netsuite: "NetSuite", powerpoint: "PowerPoint", devops: "DevOps", graphql: "GraphQL" };
const skillLabel = (s) => titleCase(s).replace(/[A-Za-z0-9]+/g, (w) => ACRONYMS[w.toLowerCase()] || w);

function monthsSince(d, now = Date.now()) {
  const m = String(d || "").match(/^(\d{4})(?:-(\d{2}))?/);
  if (!m) return null;
  const t = Date.UTC(+m[1], (+m[2] || 1) - 1, 1);
  return t > now ? null : (now - t) / (YEAR_MS / 12);
}
const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = Math.floor(v.length / 2);
  return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
};
function top(counter, n, total) {
  return [...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count, share: total ? count / total : 0 }));
}
const bump = (m, k, by = 1) => k && m.set(k, (m.get(k) || 0) + by);

const DEGREE = [
  [/ph\.?d|doctor/i, "Doctorate"],
  [/mba|master of business/i, "MBA"],
  [/master|m\.s\.|msc|m\.a\.|ms\b|ma\b/i, "Master's"],
  [/bachelor|b\.s\.|b\.a\.|bsc|bs\b|ba\b/i, "Bachelor's"],
  [/associate/i, "Associate"],
];
function degreeLevel(edu) {
  const all = arr(edu).flatMap((e) => arr(e?.degrees)).join(" | ");
  for (const [re, label] of DEGREE) if (re.test(all)) return label;
  return arr(edu).some((e) => e?.school?.name) ? "Degree not listed" : "No education listed";
}
const DEGREE_ORDER = ["Doctorate", "MBA", "Master's", "Bachelor's", "Associate", "Degree not listed", "No education listed"];

function bucketize(values, edges, labels) {
  const counts = labels.map(() => 0);
  for (const v of values) {
    if (typeof v !== "number") continue;
    let i = edges.findIndex((e) => v < e);
    if (i === -1) i = labels.length - 1;
    counts[i]++;
  }
  const total = counts.reduce((a, b) => a + b, 0);
  return labels.map((name, i) => ({ name, count: counts[i], share: total ? counts[i] / total : 0 }));
}

// ---- Talent profile from unlocked records -------------------------------------------
export function profileStats(records) {
  const now = Date.now();
  const n = records.length;
  const employers = new Map(), pastEmployers = new Map(), industries = new Map(), skills = new Map(),
    levels = new Map(), degrees = new Map(), schools = new Map(), places = new Map(), sizes = new Map();
  const tenureNow = [], tenureJob = [], years = [];
  const skillNames = new Map(); // lowercase -> first spelling seen
  const seenSkill = new Set();

  for (const p of records) {
    const current = str(p.job_company_name);
    bump(employers, current && titleCase(current));
    bump(industries, str(p.job_company_industry) && titleCase(p.job_company_industry));
    bump(sizes, str(p.job_company_size));
    for (const raw of new Set(arr(p.skills).map((x) => str(x)).filter(Boolean))) {
      const k = raw.toLowerCase();
      if (!skillNames.has(k)) skillNames.set(k, raw);
      if (!seenSkill.has(k)) { seenSkill.add(k); bump(skills, k); }
    }
    seenSkill.clear();
    for (const l of arr(p.job_title_levels).filter((x) => typeof x === "string")) bump(levels, titleCase(l));
    bump(degrees, degreeLevel(p.education));
    for (const e of arr(p.education)) bump(schools, str(e?.school?.name) && titleCase(e.school.name));
    const loc = p._match?.location?.label || str(p.location_locality) && titleCase(`${p.location_locality}${p.location_region ? ", " + p.location_region : ""}`) ||
      str(arr((arr(p.experience).find((e) => e?.is_primary) || {}).location_names)[0])?.replace(/, United States$/, "");
    bump(places, loc);

    const t = monthsSince(p.job_start_date, now);
    if (t != null) tenureNow.push(t / 12);
    const starts = [];
    const seenPast = new Set();
    for (const e of arr(p.experience)) {
      const s = monthsSince(e?.start_date, now);
      if (s != null) starts.push(s);
      const end = e?.end_date ? monthsSince(e.end_date, now) : 0;
      if (s != null && end != null && s >= end) tenureJob.push((s - end) / 12);
      const co = str(e?.company?.name);
      if (co && e?.end_date && co.toLowerCase() !== current?.toLowerCase() && !seenPast.has(co.toLowerCase())) {
        seenPast.add(co.toLowerCase());
        bump(pastEmployers, titleCase(co));
      }
    }
    years.push(typeof p.inferred_years_experience === "number" ? p.inferred_years_experience : starts.length ? Math.max(...starts) / 12 : null);
  }

  const skillTop = top(skills, 15, n).map((s) => ({ ...s, name: skillLabel(skillNames.get(s.name) || s.name) }));
  return {
    sampleSize: n,
    employers: top(employers, 10, n),
    pastEmployers: top(pastEmployers, 10, n),
    industries: top(industries, 8, n),
    companySizes: top(sizes, 8, n),
    skills: skillTop,
    seniority: top(levels, 6, n),
    education: DEGREE_ORDER.map((name) => ({ name, count: degrees.get(name) || 0, share: n ? (degrees.get(name) || 0) / n : 0 })).filter((d) => d.count),
    schools: top(schools, 8, n),
    locations: top(places, 8, n),
    tenure: {
      medianCurrentYears: median(tenureNow),
      medianPerJobYears: median(tenureJob),
      fourPlusShare: tenureNow.length ? tenureNow.filter((y) => y >= 4).length / tenureNow.length : null,
      currentRole: bucketize(tenureNow, [1, 2, 4, 7], ["Under 1 yr", "1–2 yrs", "2–4 yrs", "4–7 yrs", "7+ yrs"]),
    },
    experience: {
      medianYears: median(years),
      buckets: bucketize(years, [5, 10, 15, 20], ["Under 5 yrs", "5–10 yrs", "10–15 yrs", "15–20 yrs", "20+ yrs"]),
    },
  };
}

// ---- Salary --------------------------------------------------------------------------------
const Occupation = z.object({
  soc_code: z.string().describe("Best-fit 2018 SOC occupation code for this job, format '11-3021'."),
  soc_title: z.string().describe("The official SOC occupation title."),
  cbsa_code: z.string().describe("5-digit CBSA (metropolitan statistical area) code for the job location, e.g. '37980' for Philadelphia. Empty string if remote/none."),
  cbsa_name: z.string().describe("The metro area's name, e.g. 'Philadelphia-Camden-Wilmington, PA-NJ-DE-MD'."),
  estimate: z.object({
    p25: z.number().describe("Estimated 25th percentile base salary, USD per year, for this role and seniority in this area."),
    median: z.number(),
    p75: z.number(),
  }),
});

const OCC_SYSTEM = `Map a job to official US labor statistics categories and estimate pay. Choose the 2018 SOC code that
best fits the actual work and seniority. There is no "product manager" occupation, so map consistently:
product management of software, data or technology products (any level, including directors and heads of
product) -> 11-3021 Computer and Information Systems Managers; product marketing -> 11-2021 Marketing Managers;
engineering managers -> 11-9041 Architectural and Engineering Managers only for non-software engineering,
otherwise 11-3021; individual-contributor software engineers -> 15-1252 Software Developers. Give the
CBSA code for the metro area containing the job location. The salary estimate is for base pay for THIS role's
seniority in THIS area, from your general knowledge; it will be shown as an estimate.`;

const BLS_URL = "https://api.bls.gov/publicAPI/v2/timeseries/data/";
// OEWS datatypes: 01 employment, 04 annual mean, 11/12/13/14/15 annual 10th/25th/median/75th/90th pct.
const DT = { employment: "01", mean: "04", p10: "11", p25: "12", median: "13", p75: "14", p90: "15" };

async function blsWages(soc, cbsa, store) {
  const key = process.env.BLS_API_KEY;
  const occ = String(soc || "").replace(/\D/g, "");
  if (!key || occ.length !== 6) return null;
  const area = /^\d{5}$/.test(cbsa || "") ? `M00${cbsa}` : "N0000000";
  const cacheKey = `bls:${area}:${occ}`;
  const cached = store && (await store.get(cacheKey, { type: "json" }).catch(() => null));
  if (cached && Date.now() - cached.at < 30 * 864e5) return cached.data;

  const ids = Object.fromEntries(Object.entries(DT).map(([k, dt]) => [k, `OEU${area}000000${occ}${dt}`]));
  const res = await fetch(BLS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seriesid: Object.values(ids), latest: true, registrationkey: key }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  if (body.status !== "REQUEST_SUCCEEDED") return null;
  const byId = new Map((body.Results?.series || []).map((s) => [s.seriesID, s.data?.[0]]));
  const out = {};
  for (const [k, id] of Object.entries(ids)) {
    const v = Number(String(byId.get(id)?.value ?? "").replace(/,/g, ""));
    if (isFinite(v) && v > 0) out[k] = v;
  }
  if (!out.median && !out.mean) return area.startsWith("M") ? blsWages(soc, "", store) : null; // metro suppressed -> national
  const year = [...byId.values()].find(Boolean)?.year || null;
  const data = { ...out, year, scope: area.startsWith("M") ? "metro" : "national" };
  if (store) store.setJSON(cacheKey, { at: Date.now(), data }).catch(() => {});
  return data;
}

async function salaryInsight(job, plan, store) {
  if (process.env.DEMO_MODE === "true") return null;
  const occ = await extractStructured({
    system: OCC_SYSTEM,
    user: `Job title: ${job.title}\nLocation: ${job.location || "not specified"}${job.remote ? " (remote)" : ""}\nExperience: ${job.experience || ""}\nWhat the role is: ${plan.role_summary}`,
    schema: Occupation,
  });
  const bls = await blsWages(occ.soc_code, job.remote ? "" : occ.cbsa_code, store).catch(() => null);
  return {
    occupation: { code: occ.soc_code, title: occ.soc_title },
    area: bls?.scope === "national" ? "United States" : occ.cbsa_name || "United States",
    posted: str(job.compensation),
    official: bls,
    estimate: bls ? null : occ.estimate,
    blsConfigured: !!process.env.BLS_API_KEY,
  };
}

// ---- Title market (free autocomplete counts) ---------------------------------------------
const SMALL = new Set(["of", "and", "the", "for", "in", "at", "to", "a", "an", "on", "or"]);
const titleLabel = (t) => titleCase(t).replace(/(?!^)\b(Of|And|The|For|In|At|To|A|An|On|Or)\b/g, (w) => (SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w));

async function titleMarket(plan, store) {
  const titles = [...new Set(arr(plan.title_variants).map((t) => t.trim().toLowerCase()))].slice(0, 8);
  const rows = await Promise.all(titles.map(async (t) => {
    const { items, offline } = await suggest("title", t, store, { raw: true }).catch(() => ({ items: [], offline: true }));
    if (offline) return null;
    const hit = items.find((i) => i.name.toLowerCase() === t);
    return { name: skillLabel(titleLabel(t)), count: hit?.count || 0 };
  }));
  return rows.filter((r) => r && r.count > 0).sort((a, b) => b.count - a.count);
}

// ---- Assemble -----------------------------------------------------------------------------
export async function buildInsights({ job, plan, records, queries, matchCount, store }) {
  const [salary, titles] = await Promise.all([
    salaryInsight(job, plan, store).catch((e) => { console.error("salary insight", e); return null; }),
    titleMarket(plan, store).catch(() => []),
  ]);
  return {
    supply: {
      matchCount: matchCount || null,
      steps: arr(queries).map((q) => ({ label: q.label, total: q.total })),
    },
    titles,
    talent: profileStats(records),
    salary,
  };
}
