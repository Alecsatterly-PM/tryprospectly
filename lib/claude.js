import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";

let client;
function getClient() {
  if (!client) client = new Anthropic({ timeout: 10 * 60 * 1000 });
  return client;
}

// One structured-output call. Server-side refusal fallback is enabled so a rare
// classifier decline is retried on a fallback model instead of failing the search.
async function structuredCall({ system, user, schema, effort = "high", maxTokens = 16000 }) {
  const response = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (response.stop_reason === "refusal") {
    throw new Error("Claude declined this request. Try rephrasing the job brief.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Claude's response was cut off (max_tokens). Try a smaller candidate pool.");
  }
  if (!response.parsed_output) throw new Error("Could not parse Claude's structured response.");
  return response.parsed_output;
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
  min_years_experience: z.number().int().nullable().describe("Minimum total years of experience, or null."),
  max_years_experience: z.number().int().nullable().describe("Maximum total years of experience, or null."),
  location: z.object({
    remote_ok: z.boolean(),
    locality: z.string().nullable().describe("Lowercase city, e.g. 'austin'. Null if not specified."),
    metro: z.string().nullable().describe("Lowercase PDL metro, e.g. 'austin, texas' or 'san francisco, california'. Null if unknown."),
    region: z.string().nullable().describe("Lowercase full state/province name, e.g. 'texas'."),
    country: z.string().nullable().describe("Lowercase full country name, e.g. 'united states'."),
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
- title_variants should capture how real people describe this job on their profiles: include common synonyms,
  abbreviations and adjacent titles a strong candidate could hold, but nothing that would bring in clearly wrong people.
- Separate true requirements (must_have_skills) from preferences (nice_to_have_skills). Be conservative with
  must-haves: listing too many will hide good candidates.
- Infer seniority and years of experience from the brief when not stated explicitly.
- For location, fill locality/metro/region/country as precisely as the brief allows. If the role is remote,
  set remote_ok and still give the country if one is implied.
- evaluation_criteria are what you will later use to judge each candidate, so make them specific to this role.`;

export async function planSearch(job) {
  return structuredCall({
    system: PLANNER_SYSTEM,
    user: `Job brief:\n\n${formatJob(job)}`,
    schema: SearchPlan,
    effort: "high",
  });
}

// ---------------------------------------------------------------------------
// 2. Ranker: candidate profiles -> fit scores with reasoning
// ---------------------------------------------------------------------------

const Evaluation = z.object({
  id: z.string(),
  fit_score: z.number().int().describe("0-100 overall fit."),
  meets_must_haves: z.boolean(),
  verdict: z.enum(["strong", "good", "possible", "weak"]),
  headline: z.string().describe("Max 12 words: why this person, in recruiter shorthand."),
  rationale: z.string().describe("2-3 sentences of evidence-based reasoning citing their actual experience."),
  strengths: z.array(z.string()).describe("Up to 4 short points."),
  gaps: z.array(z.string()).describe("Up to 3 short points; concerns or unknowns."),
});
const EvaluationBatch = z.object({ evaluations: z.array(Evaluation) });

const RANKER_SYSTEM = `You are a demanding senior recruiter screening candidates for a business owner.
You will receive a job brief, the evaluation criteria, and a batch of candidate profiles from People Data Labs.
Score every candidate on true fit for this specific role, using only evidence in the profile.

Scoring rubric (apply it consistently, the same way for every batch):
- 90-100 strong: current or very recent role is a near-exact match, meets all must-haves, right seniority and location.
- 75-89 good: clearly qualified, maybe one minor gap.
- 55-74 possible: relevant background but a meaningful gap (seniority, a missing must-have, adjacent domain).
- 0-54 weak: wrong function, wrong level, stale experience, or location that cannot work.

Be skeptical: title keyword matches alone are not fit. Look at trajectory, recency, company context, tenure and
the substance of their experience.

About the data: the business owner's People Data Labs plan hides some fields (summaries, headlines, contact
details, sometimes home location and total years). A missing summary or contact detail says nothing about the
candidate, so never mark someone down for it; judge on titles, companies, tenure, trajectory and skills.
- location_source "home" or "home (verified by search)": where they live. The second means the search filtered on
  their real home location, so treat it as confirmed.
- "current job": the location of their current role; their home is unknown. Likely but unconfirmed.
- "country only": only the country is known.
- years_estimated true: years_experience was computed from the earliest job in their work history.
Penalise missing evidence for must-haves rather than assuming. Do not reward
profile completeness for its own sake. Return exactly one evaluation per candidate, using the given id.`;

export async function rankBatch(job, plan, profiles) {
  const result = await structuredCall({
    system: RANKER_SYSTEM,
    user: [
      `Job brief:\n${formatJob(job)}`,
      `Evaluation criteria:\n${plan.evaluation_criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}`,
      `Must-have skills: ${plan.must_have_skills.join(", ") || "none specified"}`,
      `Candidates (${profiles.length}):\n${JSON.stringify(profiles)}`,
    ].join("\n\n"),
    schema: EvaluationBatch,
    effort: "medium",
    maxTokens: 32000,
  });
  return result.evaluations;
}

export function formatJob(job) {
  return [
    `Job title: ${job.title}`,
    `Location: ${job.location || "not specified"}${job.remote ? " (remote OK)" : ""}`,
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
