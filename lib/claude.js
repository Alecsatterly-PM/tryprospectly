import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { splitPlaces } from "./places.js";
import { looksClinical } from "./npi.js";
import { NURSING_SPECIALTIES } from "./rosters.js";

// Model tiers, cheapest that does the job well:
//   standard: search planning, candidate ranking, outreach drafts (judgment and writing).
//   light:    places, clinical classification, job import, title checks, insights, style notes.
// Override with CLAUDE_MODEL / CLAUDE_MODEL_LIGHT.
export const MODELS = {
  standard: process.env.CLAUDE_MODEL || "claude-sonnet-5-5",
  light: process.env.CLAUDE_MODEL_LIGHT || "claude-haiku-5-5",
};
// Haiku has no server-side refusal fallback, so a light call that's declined is retried on the standard model.
const hasServerFallback = (model) => !/haiku/.test(model);

let client;
function getClient() {
  if (!client) client = new Anthropic({ timeout: 10 * 60 * 1000 });
  return client;
}

// One structured-output call.
async function structuredCall({ system, user, schema, effort = "medium", maxTokens = 16000, tier = "standard" }) {
  const model = MODELS[tier] || MODELS.standard;
  let response;
  try {
    response = await callParse(model);
    if (response.stop_reason === "refusal" && !hasServerFallback(model) && model !== MODELS.standard) response = await callParse(MODELS.standard);
  } catch (err) {
    // Never show raw API errors to the recruiter; keep the detail in the logs.
    console.error("claude", model, err?.status, err?.message);
    const e = new Error(err?.status === 429 || err?.status >= 500
      ? "Our AI service is busy right now. Wait a minute and try again."
      : "Something went wrong preparing this search. Try again in a moment.");
    e.cause = err;
    throw e;
  }
  function callParse(m) {
    return getClient().beta.messages.parse({
      model: m,
      max_tokens: maxTokens,
      ...(hasServerFallback(m) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      output_config: { effort, format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content: user }],
    });
  }
  if (response.stop_reason === "refusal") {
    throw new Error("Claude declined this request. Try rephrasing the job brief.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Claude's response was cut off (max_tokens). Try a smaller candidate pool.");
  }
  if (!response.parsed_output) throw new Error("Could not parse Claude's structured response.");
  return response.parsed_output;
}

// Generic structured extraction (used by the job importer).
// Light tier by default; pass tier: "standard" where writing quality is visible (outreach drafts).
export async function extractStructured({ system, user, schema, tier = "light", effort = "low" }) {
  return structuredCall({ system, user, schema, effort, maxTokens: 8000, tier });
}

// ---------------------------------------------------------------------------
// 1. Planner: plain-English job brief -> structured search plan for PDL
// ---------------------------------------------------------------------------

export const SearchPlan = z.object({
  role_summary: z.string().describe("One or two sentences restating who we are looking for."),
  title_variants: z
    .array(z.string())
    .describe("8-20 lowercase job titles a strong candidate might currently hold (synonyms, regional and seniority variants)."),
  title_keywords: z
    .array(z.string())
    .describe("2-6 lowercase single words or short phrases that must appear in a relevant job title, e.g. 'backend', 'controller'."),
  seniority_levels: z
    .array(z.enum(["cxo", "owner", "vp", "director", "partner", "senior", "manager", "entry", "training"]))
    .describe("PDL job_title_levels values that fit the role. Empty if seniority is not important."),
  must_have_skills: z.array(z.string()).describe("Lowercase skills that are true requirements."),
  nice_to_have_skills: z.array(z.string()).describe("Lowercase skills that are a plus."),
  industries: z.array(z.string()).describe("Lowercase LinkedIn-style industry names that are relevant. Empty if any industry works."),
  domain: z
    .object({
      name: z.string().describe("Short name of the domain the candidate must know, e.g. 'HR tech', 'payments', 'medical devices'. Empty string if none."),
      required: z.boolean().describe("True if experience in this domain is a core requirement of the role."),
      companies: z
        .array(z.string())
        .describe("25-60 lowercase company names whose employees have this domain experience: leaders, mid-size players, well-known startups and close competitors, as they appear on LinkedIn (include common name variants, e.g. 'phenom' and 'phenom people'). Empty if no domain."),
      industries: z
        .array(z.string())
        .describe("Lowercase LinkedIn industries SPECIFIC to this domain, e.g. 'human resources', 'staffing and recruiting'. Never generic ones like 'computer software', 'internet', 'information technology and services'."),
    })
    .describe("Domain experience the role needs. PDL tags most tech companies with generic industries, so the companies list is how we find people with this domain experience."),
  min_years_experience: z.number().int().nullable().describe("Minimum total years of experience, or null."),
  max_years_experience: z.number().int().nullable().describe("Maximum total years of experience, or null."),
  location: z.object({
    remote_ok: z.boolean(),
    locality: z.string().nullable().describe("Lowercase city, e.g. 'austin'. Null if not specified."),
    metro: z.string().nullable().describe("Lowercase PDL metro, e.g. 'austin, texas' or 'san francisco, california'. Null if unknown."),
    region: z.string().nullable().describe("Lowercase full state/province name, e.g. 'texas'."),
    country: z.string().nullable().describe("Lowercase full country name, e.g. 'united states'."),
    nearby: z
      .array(
        z.object({
          locality: z.string().describe("Lowercase town or city name as it appears in addresses, e.g. 'north wales'."),
          region: z.string().describe("Lowercase full state/province name."),
          miles: z.number().describe("Approximate driving distance in miles from the job location."),
        }),
      )
      .describe("Towns and cities within ~40 miles of the job location (including the job's own town at 0), nearest first. 40-120 entries; include small boroughs and townships people list as their home. Empty for remote roles or when no town is given."),
  }),
  exclude_titles: z.array(z.string()).describe("Lowercase title words/phrases to exclude, e.g. 'intern', 'recruiter'."),
  exclude_companies: z.array(z.string()).describe("Lowercase company names to exclude (e.g. the hiring company itself, if stated)."),
  evaluation_criteria: z
    .array(z.string())
    .describe("5-8 concrete criteria a recruiter would use to judge fit, most important first."),
  explanation: z.string().describe("Plain-English explanation of the search strategy for the business owner."),
});

const PLANNER_SYSTEM = `You are an expert technical and executive sourcer. A business owner gives you a job brief.
Turn it into a precise search plan for the People Data Labs (PDL) person database.

Guidelines:
- PDL stores titles, skills, industries and locations in lowercase. Return everything lowercase.
- The job title in the brief may be an internal or client-invented title that few candidates use. Base the
  search on what the job actually is (from the description), not on unusual wording in the title.
- title_variants should capture how real people describe this job on their profiles: include common synonyms,
  abbreviations and adjacent titles a strong candidate could hold, but nothing that would bring in clearly wrong people.
- Separate true requirements (must_have_skills) from preferences (nice_to_have_skills). Be conservative with
  must-haves: listing too many will hide good candidates.
- Infer seniority and years of experience from the brief when not stated explicitly.
- For location, fill locality/metro/region/country as precisely as the brief allows. If the role is remote,
  set remote_ok and still give the country if one is implied. For on-site/hybrid roles, list nearby towns with
  realistic driving distances: the search uses them to find people within commuting distance, since a metro area
  (e.g. all of greater Philadelphia) is far wider than a commute.
- The location may be a city ("Austin, TX"), a whole state ("Texas") or a whole country ("Canada"): fill only the
  levels it names (a state has no locality; a country has no locality or region).
- evaluation_criteria are what you will later use to judge each candidate, so make them specific to this role.
- domain: if the brief needs experience in a specific domain (an industry, product space or customer type), name it
  and list the companies that define it. People's skills lists in PDL are self-reported and patchy, and industries
  are often generic (an HR-tech company is usually tagged "computer software"), so where someone has worked is the
  most reliable signal. Be generous and specific: include the obvious leaders AND the mid-size and niche players.
- must_have_skills are matched against self-reported skills lists, so keep them to concrete, commonly listed skills;
  put domain knowledge (e.g. "HR tech") in domain, not in must_have_skills.

Writing for the business owner: never mention People Data Labs, PDL, data plans or where the data comes from.
Refer to "the profile" or "the search" instead. Refer to candidates by name or as "they"; never guess
anyone's gender from their name.`;

// One extra office of a multi-location job, looked up on its own (folding several into the
// plan schema makes the structured-output grammar too large).
const Place = z.object({
  locality: z.string().nullable().describe("Lowercase city, or null when the location is a whole state or country."),
  metro: z.string().nullable().describe("Lowercase PDL metro, e.g. 'austin, texas'. Null if unknown or not a city."),
  region: z.string().nullable().describe("Lowercase full state/province name, or null for a whole country."),
  country: z.string().nullable().describe("Lowercase full country name."),
  nearby: z
    .array(z.object({ locality: z.string(), region: z.string(), miles: z.number() }))
    .describe("Lowercase towns within ~40 miles (the city itself at 0), nearest first, 40-120 entries with full state names. Empty for a state or country."),
});

function placeFor(text) {
  return structuredCall({
    system: "You turn a job location into structured, lowercase place fields for a people search. Fill only the levels the location names: a whole state has no locality; a whole country has no locality or region. For a city, list the nearby towns people would commute from, with realistic driving distances.",
    user: `Location: ${text}`,
    schema: Place,
    effort: "low",
    tier: "light",
  });
}

// Clinical roles: which specialties to look up in the federal provider (NPI) registry.
const Clinical = z.object({
  clinical: z.boolean().describe("True only if the role itself requires a clinical license (nurse, physician, NP, PA, therapist, pharmacist...). False for non-clinical jobs at healthcare companies (recruiters, admin, sales, IT)."),
  taxonomies: z.array(z.string()).describe("1-3 NUCC provider taxonomy names exactly as the NPI registry spells them, broadest useful level, e.g. 'Registered Nurse', 'Nurse Practitioner', 'Physician Assistant', 'Internal Medicine', 'Family Medicine', 'Nurse Anesthetist, Certified Registered', 'Pharmacist', 'Physical Therapist', 'Licensed Practical Nurse', 'Psychiatry & Neurology'. Empty if not clinical."),
  credentials: z.array(z.string()).describe("Credentials the role needs, e.g. 'RN', 'NP', 'MD', 'PA-C'. Empty if none."),
  nursing_specialties: z.array(z.enum(Object.keys(NURSING_SPECIALTIES))).describe("For nursing roles: the board specialty categories that fit (1-3). Empty otherwise."),
  counties: z.array(z.object({ county: z.string().describe("County name without the word County, e.g. 'Harris'."), state: z.string().describe("Two-letter state code.") }))
    .describe("US counties whose residents could commute to the job location(s) within the commute radius, including each location's own county. Empty for remote roles."),
});
export async function clinicalPlan(job) {
  return structuredCall({
    system: "You classify job briefs for a healthcare recruiting search that uses the US federal NPI provider registry.",
    user: `Job title: ${job.title}\nLocation(s): ${job.location || "not given"}${job.arrangement === "remote" || job.remote ? " (remote)" : ` (commute radius ${job.radius || 20} miles)`}\n\n${String(job.description || "").slice(0, 4000)}\n\nMust-haves: ${job.mustHaves || "none"}`,
    schema: Clinical,
    effort: "low",
    tier: "light",
  });
}

export async function planSearch(job) {
  // Several offices: the main plan is built for the first one; each other one is looked up
  // separately and in parallel, then searched alongside it.
  const places = splitPlaces(job.location);
  const others = places.slice(1);
  const [plan, extra, clinical] = await Promise.all([
    structuredCall({
      system: PLANNER_SYSTEM,
      user: `Job brief:\n\n${formatJob(others.length ? { ...job, location: places[0] } : job)}${others.length ? `\n\n(The role can also be based in: ${others.join("; ")}. Those offices are searched separately; plan the location for ${places[0]} only.)` : ""}`,
      schema: SearchPlan,
      effort: "medium",
    }),
    Promise.all(others.map((p) => placeFor(p).catch(() => null))),
    looksClinical(job) ? clinicalPlan(job).catch(() => null) : null,
  ]);
  if (clinical?.clinical && clinical.taxonomies.length) plan.clinical = clinical;
  if (plan.location) plan.location.others = extra.filter(Boolean);
  return plan;
}

// ---------------------------------------------------------------------------
// 2. Ranker: candidate profiles -> fit scores with reasoning
// ---------------------------------------------------------------------------

const grade = (what) => z.number().int().describe(`0-100: ${what}`);
const Evaluation = z.object({
  id: z.string(),
  scores: z.object({
    current_title: grade("how closely their CURRENT job (title, function, level, scope) matches this role"),
    past_titles: grade("how relevant their EARLIER roles are (trajectory toward this job, recency)"),
    location: grade("how well where they live fits the job location (the NEAREST one, when several are listed); for remote roles, whether their country/time zone works"),
    skills: grade("evidence of the must-have and nice-to-have skills"),
    education: grade("relevance of degree level and field to the role; 50 if not listed and not required"),
    experience: grade("years and seniority vs. what the role needs (too junior or far too senior both lower it)"),
    industry: grade("relevance of their industries and company types (size, stage) to this role"),
  }),
  meets_must_haves: z.boolean(),
  headline: z.string().describe("Max 12 words: why this person, in recruiter shorthand."),
  rationale: z.string().describe("2-3 sentences of evidence-based reasoning citing their actual experience."),
  strengths: z.array(z.string()).describe("Up to 4 short points."),
  gaps: z.array(z.string()).describe("Up to 3 short points; concerns or unknowns."),
});
const EvaluationBatch = z.object({ evaluations: z.array(Evaluation) });

const RANKER_SYSTEM = `You are a demanding senior recruiter screening candidates for a business owner.
You will receive a job brief, the evaluation criteria, and a batch of candidate profiles from People Data Labs.
Grade every candidate separately on each criterion below, 0-100, using only evidence in the profile. The app
combines your grades with the business owner's weights, so grade each criterion on its own merits and do not
let one criterion leak into another (a perfect title does not raise the location grade, and so on).

How to grade each criterion (apply it the same way for every batch):
- current_title: 90-100 same role and level now; 70-89 same function, adjacent title or one level off;
  40-69 related function; 0-39 different function. Judge the substance of the role, not title keywords.
- past_titles: 90-100 a clear track record in this kind of role; 60-89 relevant earlier roles; 30-59 some
  overlap; 0-29 none. More recent relevant roles count for more.
- Some candidates have a "license" (from the federal provider registry or a state board of nursing): treat it as
  verified proof of their credential, specialty and state license. Candidates found only in a registry have little
  or no dated work history; judge
  current_title on their specialty and credential, score past_titles, industry and experience 50 when unknown
  (don't treat missing history as a red flag), and location on their practice location. Their company, when set, is
  the organization registered at their practice address (license.practice.site): call it where they practise
  ("practises at X"), not a confirmed employer. Never guess an employer beyond that.
- location (on-site/hybrid roles): judge by commute to the job location, using the commute radius given. When the job
  lists several locations, judge by the NEAREST one: living near any of them is a full match.
  95-100 within half the radius; 80-94 within the radius; 50-79 a long commute (up to ~1.5x the radius);
  30-49 same state, would need to relocate; 10-29 same country, far away; 0-9 different country.
  A location shown as "Within N mi of <town>" was verified by the search and is within the radius.
  Use location_source (below).
- skills: 90-100 every must-have evidenced plus nice-to-haves; 70-89 must-haves evidenced; 40-69 some;
  0-39 little evidence. Evidence includes their roles and what their employers do, not just the skills list.
- education: relevance of degree and field. If the role doesn't call for a degree and none is listed, give 50.
- experience: fit of years and seniority to the role.
- industry: fit of their domain, company size and stage to the role. Judge by what their employers actually do,
  using your own knowledge of those companies: PDL tags many companies with generic industries (an HR-tech product
  company shows as "computer software", a talent consultancy as "management consulting").
meets_must_haves: true if the profile shows evidence of every must-have, from any source: titles, what their
employers do (e.g. product roles at SmartRecruiters and Phenom are evidence of HR tech), or the skills list.

Skills lists are self-reported LinkedIn skills, often old and incomplete. A skill missing from the list is NOT
evidence the person lacks it; only mark a must-have as missing when nothing in their roles or employers supports it.

About the data: the business owner's People Data Labs plan hides some fields (summaries, headlines, contact
details, sometimes home location and total years). A missing summary or contact detail says nothing about the
candidate, so never mark someone down for it.
- location_source "home" or "home (verified by search)": where they live. The second means the search filtered on
  their real home location, so treat it as confirmed.
- "current job": the location of their current role; their home is unknown. Likely but unconfirmed; grade it a
  little below a confirmed match.
- "country only": only the country is known.
- years_estimated true: years_experience was computed from the earliest job in their work history.
Return exactly one evaluation per candidate, using the given id.

Writing for the business owner: never mention People Data Labs, PDL, data plans or where the data comes from.
Refer to "the profile" or "the search" instead. Refer to candidates by name or as "they"; never guess
anyone's gender from their name.`;

export async function rankBatch(job, plan, profiles, calibration = "") {
  const result = await structuredCall({
    system: RANKER_SYSTEM,
    user: [
      `Job brief:\n${formatJob(job)}`,
      `Evaluation criteria:\n${plan.evaluation_criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}`,
      plan.location?.radius && !plan.location.remote_ok ? `Commute radius: ${plan.location.radius} miles from ${job.location}` : "",
      `Must-have skills: ${plan.must_have_skills.join(", ") || "none specified"}`,
      plan.domain?.name ? `Domain experience wanted: ${plan.domain.name}${plan.domain.required ? " (required)" : ""}. Companies in this domain include: ${plan.domain.companies.slice(0, 40).join(", ")}.` : "",
      calibration || "",
      `Candidates (${profiles.length}):\n${JSON.stringify(profiles)}`,
    ].filter(Boolean).join("\n\n"),
    schema: EvaluationBatch,
    effort: "medium",
    maxTokens: 32000,
  });
  return result.evaluations;
}

export function formatJob(job) {
  return [
    `Job title: ${job.title}`,
    `Work arrangement: ${job.arrangement === "hybrid" ? "hybrid" : job.remote || job.arrangement === "remote" ? "remote" : "on-site"}`,
    `Location: ${job.location || "not specified"}${job.remote || job.arrangement === "remote" ? " (remote: anywhere in this area)" : job.radius ? ` (candidates within ~${job.radius} miles)` : ""}`,
    job.experience ? `Experience level: ${job.experience}` : null,
    job.mustHaves ? `Must-haves: ${job.mustHaves}` : null,
    job.niceToHaves ? `Nice-to-haves: ${job.niceToHaves}` : null,
    job.exclusions ? `Exclude / dealbreakers: ${job.exclusions}` : null,
    job.compensation ? `Compensation: ${job.compensation}` : null,
    job.company ? `About the company: ${job.company}` : null,
    `Description:\n${job.description}`,
  ]
    .filter(Boolean)
    .join("\n");
}
