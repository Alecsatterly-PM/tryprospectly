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
  location: ["Austin, Texas, United States", "Philadelphia, Pennsylvania, United States", "Seattle, Washington, United States", "Boston, Massachusetts, United States",
    "Denver, Colorado, United States", "New York, New York, United States", "San Francisco, California, United States", "Chicago, Illinois, United States"],
};

// Display form: drop ", United States" for US places (people type "New York, NY").
const tidy = (field, name) => (field === "location" ? name.replace(/, United States$/, "") : name);

function fallback(field, text) {
  const t = text.toLowerCase();
  return (FALLBACK[field] || []).filter((n) => n.toLowerCase().includes(t)).slice(0, 8).map((name) => ({ name: tidy(field, name), count: null }));
}

export async function suggest(field, rawText, store = null, { raw = false } = {}) {
  const text = String(rawText || "").trim().toLowerCase().slice(0, raw ? 150 : 60);
  if (!FIELDS.has(field) || text.length < 2) return { items: [] };
  const key = `${raw ? "raw:" : ""}${field}:${text}`;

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
  if (!apiKey || process.env.DEMO_MODE === "true") return { items: raw ? [] : fallback(field, text), offline: true };

  try {
    const url = `${AUTOCOMPLETE_URL}?${new URLSearchParams({ field, text, size: "12", titlecase: "true" })}`;
    const res = await fetch(url, { headers: { "X-Api-Key": apiKey }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { items: raw ? [] : fallback(field, text), limited: res.status === 429, offline: true };
    const body = await res.json();
    const items = (body.data || [])
      .filter((d) => d?.name && (raw || (d.count ?? 0) >= MIN_COUNT[field]))
      .slice(0, raw ? 12 : 8)
      .map((d) => ({ name: tidy(field, d.name), count: d.count }));
    const entry = { at: Date.now(), items };
    memory.set(key, entry);
    if (memory.size > 2000) memory.delete(memory.keys().next().value);
    if (store) store.setJSON(encodeURIComponent(key), entry).catch(() => {});
    return { items };
  } catch {
    return { items: raw ? [] : fallback(field, text), offline: true };
  }
}

// ---- Spelling / wording check -----------------------------------------------------------
const Check = z.object({
  corrections: z.array(
    z.object({
      field: z.enum(["location", "mustHaves", "niceToHaves"]),
      original: z.string().describe("The exact text as typed (for skills: the single comma-separated item)."),
      suggestion: z.string().describe("The corrected text."),
    }),
  ),
});

const CHECK_SYSTEM = `You proofread a recruiter's job search form. Flag only clear misspellings or typos in the
location and skills (e.g. "Chicgo, IL" -> "Chicago, IL",
"agle" -> "Agile", "postgress" -> "PostgreSQL", "kubernets" -> "Kubernetes").
Do NOT flag: correct terms, abbreviations people really use (PM, VP, HR tech, SaaS, AI), stylistic choices,
capitalization alone, or anything you are not sure about. For locations, keep the same place; only fix the spelling.
Write each suggestion with standard capitalization ("Product Manager", "New York, NY", "PostgreSQL"), even if
the recruiter typed in lowercase. If a title or skill is cut off mid-word ("prodcut man"), complete it.
Return an empty list when everything is fine.`;

export async function checkTerms(fields) {
  const f = {
    location: String(fields?.location || "").slice(0, 200),
    mustHaves: String(fields?.mustHaves || "").slice(0, 600),
    niceToHaves: String(fields?.niceToHaves || "").slice(0, 600),
  };
  if (!Object.values(f).some((v) => v.trim())) return { corrections: [] };
  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) return { corrections: [] };
  const out = await extractStructured({
    system: CHECK_SYSTEM,
    user: `Location: ${f.location}\nMust-have skills (comma-separated): ${f.mustHaves}\nNice-to-have skills (comma-separated): ${f.niceToHaves}`,
    schema: Check,
  });
  // Keep only corrections that refer to text actually in the form and change something.
  const corrections = out.corrections.filter(
    (c) => c.original && c.suggestion && c.original.trim().toLowerCase() !== c.suggestion.trim().toLowerCase() &&
      (f[c.field] || "").toLowerCase().includes(c.original.trim().toLowerCase()),
  );
  return { corrections };
}

// ---- Job title check ------------------------------------------------------------------
// Client-invented titles ("Director of AI products and tech badass") match almost nobody,
// because candidates describe themselves with standard titles. Look up how many profiles
// use the title; if very few, have Claude propose the titles people in this role actually
// use, and keep only proposals that real profiles carry.

export const COMMON_TITLE_MIN = 300; // profiles; below this a title is treated as unusual

async function exactTitleCount(title, store, { retry = true } = {}) {
  const { items, offline, limited } = await suggest("title", title, store, { raw: true });
  // Rate limited (60/min shared across everyone using the key): wait briefly and retry once.
  if (offline && limited && retry) {
    await new Promise((r) => setTimeout(r, 1500));
    return exactTitleCount(title, store, { retry: false });
  }
  if (offline) return null;
  const hit = items.find((i) => i.name.toLowerCase() === title.trim().toLowerCase());
  return hit ? hit.count ?? null : 0;
}

const TitleVerdict = z.object({
  standard: z.boolean().describe("True if this is a standard, widely used job title."),
  titles: z.array(z.string()).describe("If not standard: 3-5 standard titles for this role, closest match first. Empty if standard."),
});

const TitleIdeas = z.object({
  titles: z.array(z.string()).describe("3-6 standard job titles, closest match to the role first."),
});

const TITLE_SYSTEM = `A recruiter entered a job title that few candidates use on their profiles, often because a
client invented it. Propose 3-6 standard job titles that people doing THIS job actually put on their LinkedIn
profiles, closest match to the role first. Keep the same function and seniority (a director stays a director); use the job
description to understand the real role. Use plain, widely used titles with standard capitalization, no
company-specific words, slang or jokes. If the title is just misspelled, put the corrected spelling first.`;

export async function checkTitle({ title, description = "", experience = "" }, store = null) {
  const t = String(title || "").trim().slice(0, 150);
  if (t.length < 3) return { status: "skip" };
  const count = await exactTitleCount(t, store);
  if (count !== null && count >= COMMON_TITLE_MIN) return { status: "ok", count };
  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) return { status: "unknown" };
  // Profile counts unavailable (e.g. rate limited): don't wave the title through; let Claude judge.
  if (count === null) {
    const verdict = await extractStructured({
      system: TITLE_SYSTEM.replace("A recruiter entered a job title that few candidates use on their profiles, often because a\nclient invented it.", "A recruiter entered a job title. First decide whether it is a standard title many people use on LinkedIn.")
        + "\nSet standard=true for common, widely used titles (e.g. 'Director of Product Management'); false for invented, internal or joke titles.",
      user: `Title entered: ${t}\nExperience: ${String(experience).slice(0, 200)}\nJob description: ${String(description).slice(0, 2000)}`,
      schema: TitleVerdict,
    });
    if (verdict.standard) return { status: "ok", count: null };
    const seen = new Set([t.toLowerCase()]);
    const suggestions = verdict.titles.map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))
      .slice(0, 5).map((title) => ({ title, count: null }));
    return { status: "rare", count: null, suggestions };
  }

  const ideas = await extractStructured({
    system: TITLE_SYSTEM,
    user: `Title entered: ${t}\nExperience: ${String(experience).slice(0, 200)}\nJob description: ${String(description).slice(0, 2000)}`,
    schema: TitleIdeas,
  });
  const seen = new Set([t.toLowerCase()]);
  const candidates = ideas.titles.map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 6);
  const counted = await Promise.all(candidates.map(async (name) => ({ title: name, count: await exactTitleCount(name, store).catch(() => 0) })));
  // Keep Claude's order (closest match to the role first); the counts show how common each is.
  const suggestions = counted.filter((c) => c.count >= COMMON_TITLE_MIN).slice(0, 5);
  return { status: "rare", count, suggestions };
}
