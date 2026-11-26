// Typeahead suggestions for job titles, skills and locations, plus spelling checks.
//
// Suggestions come from PDL's Autocomplete API: free (no credits), but limited to
// 60 calls a minute and 1,000 a day per key, so results are cached and the page
// only asks after a short typing pause. Using PDL's own wording also makes the
// later search match better.

import { z } from "zod";
import { extractStructured } from "./claude.js";

const AUTOCOMPLETE_URL = "https://api.peopledatalabs.com/v5/autocomplete";
const FIELDS = new Set(["title", "skill", "location"]);
// Below this many profiles a suggestion is usually a typo someone else made ("Prodcut Manager").
const MIN_COUNT = { title: 200, skill: 500, location: 200 };
const CACHE_TTL = 7 * 24 * 3600 * 1000;

const memory = new Map(); // warm-instance cache: key -> { at, items }

// Offline fallback (demo mode / no key / rate limited).
const FALLBACK = {
  title: ["Product Manager", "Senior Product Manager", "Director of Product Management", "Group Product Manager", "Principal Product Manager",
    "Software Engineer", "Senior Software Engineer", "Backend Engineer", "Staff Software Engineer", "Engineering Manager", "Data Engineer",
    "Data Scientist", "Controller", "Corporate Controller", "Accounting Manager", "Recruiter", "Technical Recruiter", "Talent Acquisition Manager"],
  skill: ["Agile Methodologies", "Product Management", "Product Strategy", "Machine Learning", "Artificial Intelligence (AI)", "Python", "SQL",
    "Go", "PostgreSQL", "Kafka", "Amazon Web Services (AWS)", "Distributed Systems", "Financial Reporting", "US GAAP", "NetSuite", "SOX Compliance",
    "Recruiting", "Talent Acquisition", "HR Technology"],
  location: ["Austin, Texas, United States", "Philadelphia, Pennsylvania, United States", "Lansdale, Pennsylvania, United States",
    "Denver, Colorado, United States", "New York, New York, United States", "San Francisco, California, United States", "Chicago, Illinois, United States"],
};

// Display form: drop ", United States" for US places (people type "Lansdale, PA").
const tidy = (field, name) => (field === "location" ? name.replace(/, United States$/, "") : name);

function fallback(field, text) {
  const t = text.toLowerCase();
  return (FALLBACK[field] || []).filter((n) => n.toLowerCase().includes(t)).slice(0, 8).map((name) => ({ name: tidy(field, name), count: null }));
}

export async function suggest(field, rawText, store = null) {
  const text = String(rawText || "").trim().toLowerCase().slice(0, 60);
  if (!FIELDS.has(field) || text.length < 2) return { items: [] };
  const key = `${field}:${text}`;

  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return { items: hit.items, cached: true };
  if (store) {
    const saved = await store.get(encodeURIComponent(key), { type: "json" }).catch(() => null);
    if (saved && Date.now() - saved.at < CACHE_TTL) {
      memory.set(key, saved);
      return { items: saved.items, cached: true };
    }
  }

  const apiKey = process.env.PDL_API_KEY;
  if (!apiKey || process.env.DEMO_MODE === "true") return { items: fallback(field, text) };

  try {
    const url = `${AUTOCOMPLETE_URL}?${new URLSearchParams({ field, text, size: "12", titlecase: "true" })}`;
    const res = await fetch(url, { headers: { "X-Api-Key": apiKey }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { items: fallback(field, text), limited: res.status === 429 };
    const body = await res.json();
    const items = (body.data || [])
      .filter((d) => d?.name && (d.count ?? 0) >= MIN_COUNT[field])
      .slice(0, 8)
      .map((d) => ({ name: tidy(field, d.name), count: d.count }));
    const entry = { at: Date.now(), items };
    memory.set(key, entry);
    if (memory.size > 2000) memory.delete(memory.keys().next().value);
    if (store) store.setJSON(encodeURIComponent(key), entry).catch(() => {});
    return { items };
  } catch {
    return { items: fallback(field, text) };
  }
}

// ---- Spelling / wording check -----------------------------------------------------------
const Check = z.object({
  corrections: z.array(
    z.object({
      field: z.enum(["title", "location", "mustHaves", "niceToHaves"]),
      original: z.string().describe("The exact text as typed (for skills: the single comma-separated item)."),
      suggestion: z.string().describe("The corrected text."),
    }),
  ),
});

const CHECK_SYSTEM = `You proofread a recruiter's job search form. Flag only clear misspellings or typos in the
job title, location, and skills (e.g. "Prodcut Manager" -> "Product Manager", "Lansdal, PA" -> "Lansdale, PA",
"agle" -> "Agile", "postgress" -> "PostgreSQL", "kubernets" -> "Kubernetes").
Do NOT flag: correct terms, abbreviations people really use (PM, VP, HR tech, SaaS, AI), stylistic choices,
capitalization alone, or anything you are not sure about. For locations, keep the same place; only fix the spelling.
Write each suggestion with standard capitalization ("Product Manager", "Lansdale, PA", "PostgreSQL"), even if
the recruiter typed in lowercase. If a title or skill is cut off mid-word ("prodcut man"), complete it.
Return an empty list when everything is fine.`;

export async function checkTerms(fields) {
  const f = {
    title: String(fields?.title || "").slice(0, 200),
    location: String(fields?.location || "").slice(0, 200),
    mustHaves: String(fields?.mustHaves || "").slice(0, 600),
    niceToHaves: String(fields?.niceToHaves || "").slice(0, 600),
  };
  if (!Object.values(f).some((v) => v.trim())) return { corrections: [] };
  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) return { corrections: [] };
  const out = await extractStructured({
    system: CHECK_SYSTEM,
    user: `Job title: ${f.title}\nLocation: ${f.location}\nMust-have skills (comma-separated): ${f.mustHaves}\nNice-to-have skills (comma-separated): ${f.niceToHaves}`,
    schema: Check,
  });
  // Keep only corrections that refer to text actually in the form and change something.
  const corrections = out.corrections.filter(
    (c) => c.original && c.suggestion && c.original.trim().toLowerCase() !== c.suggestion.trim().toLowerCase() &&
      (f[c.field] || "").toLowerCase().includes(c.original.trim().toLowerCase()),
  );
  return { corrections };
}
