// Reaching out to candidates.
//
// 1. Contact info: an on-demand People Data Labs lookup for one candidate the account already
//    owns. It costs the recruiter 1 credit, but only when a real email or phone comes back.
//    Results are kept in a shared cache so Prospectly never pays twice for the same person,
//    and on the account so the recruiter never pays twice either.
// 2. Message drafts: Claude writes a short, personal email or LinkedIn note from the job brief
//    and why the candidate fits. Free.

import { z } from "zod";
import { contactInfo } from "./pdl.js";
import { extractStructured } from "./claude.js";
import { getAccount, balanceOf, getProject } from "./accounts.js";

const ENRICH_URL = "https://api.peopledatalabs.com/v5/person/enrich";
const MASKED_RETRY_DAYS = 7; // try again later in case the data plan gains contact fields
export const CONTACT_COST = 1;

export class OutreachError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.userFacing = true; }
}

const uidOf = (user) => user?.id || "local";
async function getJSON(store, key) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? null; }

// Only personal emails and phone numbers count: recruiters don't reach out at someone's current job.
const hasContact = (c) => !!(c && ((c.personalEmails || []).length || (c.phones || []).length));

// Contact lookups run as a waterfall: each provider is tried in order until one returns a
// real email or phone. Add a provider by appending an adapter here (and its API key in
// Netlify); nothing else changes. Which provider answered is kept internally, never shown.
const PROVIDERS = [
  {
    name: "pdl",
    enabled: () => !!process.env.PDL_API_KEY,
    async find({ pdlId }) {
      const url = `${ENRICH_URL}?${new URLSearchParams({ pdl_id: pdlId, titlecase: "true" })}`;
      const res = await fetch(url, { headers: { "X-Api-Key": process.env.PDL_API_KEY }, signal: AbortSignal.timeout(15000) });
      if (res.status === 404) return { emails: [], phones: [], masked: false };
      if (!res.ok) throw new Error(`pdl contact lookup failed (${res.status})`);
      const c = contactInfo((await res.json()).data || {});
      return { personalEmails: c.personalEmails, workEmails: c.workEmails, emails: c.emails, phones: c.phones, masked: c.masked && !hasContact(c) };
    },
  },
  // Next in line (when added): a waterfall/aggregator API or another contact database,
  // looked up by name + current company + LinkedIn URL from the stored profile.
];

async function lookup(pdlId, profile, contact) {
  if (process.env.DEMO_MODE === "true") {
    const slug = String(pdlId).slice(-6).toLowerCase();
    return { personalEmails: [`candidate.${slug}@example.com`], workEmails: [`c.${slug}@currentjob.example`], emails: [`candidate.${slug}@example.com`, `c.${slug}@currentjob.example`], phones: ["+1 555 010 0199"], masked: false, provider: "demo" };
  }
  const active = PROVIDERS.filter((p) => p.enabled());
  if (!active.length) throw new OutreachError("Contact lookups aren't set up yet.", 503);
  let masked = false;
  let lastError = null;
  let workOnly = [];
  for (const p of active) {
    try {
      const r = await p.find({ pdlId, name: profile?.name, company: profile?.company, linkedin: contact?.linkedin });
      if (hasContact(r)) return { ...r, masked: false, provider: p.name };
      if ((r.workEmails || []).length) workOnly = r.workEmails;
      masked = masked || !!r.masked;
    } catch (err) {
      lastError = err;
      console.error(`contact provider ${p.name}:`, err.message);
    }
  }
  if (lastError && !masked) throw new OutreachError("Contact lookup is temporarily unavailable. No credit was used. Please try again.", 503);
  return { personalEmails: [], workEmails: workOnly, emails: workOnly, phones: [], masked };
}

export async function revealContact({ accounts, cache, user, candidateId }) {
  const uid = uidOf(user);
  if (!candidateId || String(candidateId).length > 200) throw new OutreachError("Unknown candidate.");
  const entry = await getJSON(accounts, `c/${uid}/${candidateId}`);
  if (!entry) throw new OutreachError("That candidate isn't in your account.", 404);
  if (entry.contactRevealed && hasContact(entry.contact)) return { found: true, contact: entry.contact, charged: 0 };

  // Shared cache first; otherwise look them up (only if they could pay for a hit).
  let found = cache ? await getJSON(cache, `x/${candidateId}`) : null;
  const stale = found?.masked && Date.now() - (found.fetchedAt || 0) > MASKED_RETRY_DAYS * 864e5;
  if (!found || stale) {
    const acct = await getAccount(accounts, user);
    if (balanceOf(acct) < CONTACT_COST) throw new OutreachError("You need 1 credit to get contact info. Buy credits to continue.", 402);
    found = { ...(await lookup(candidateId, entry.profile, entry.contact)), fetchedAt: Date.now() };
    if (cache) await cache.setJSON(`x/${candidateId}`, found);
  }
  if (!hasContact(found)) {
    const work = found.workEmails || [];
    return {
      found: false, charged: 0, workEmails: work,
      reason: found.masked ? "plan" : "none",
      message: work.length
        ? "No personal email or phone found, only their current work email (shown below). No credit was used."
        : found.masked
          ? "Personal contact details for this person aren't available yet. No credit was used."
          : "No personal email or phone number is on record for this person. No credit was used.",
    };
  }

  // Charge once per account, then keep it on their candidate for good.
  const acct = await getAccount(accounts, user);
  if (balanceOf(acct) < CONTACT_COST) throw new OutreachError("You need 1 credit to get contact info. Buy credits to continue.", 402);
  acct.used = (acct.used || 0) + CONTACT_COST;
  acct.ledger = [...(acct.ledger || []), { at: Date.now(), delta: -CONTACT_COST, reason: `Contact info: ${entry.profile?.name || "candidate"}` }].slice(-500);
  await accounts.setJSON(`a/${uid}`, acct);
  entry.contact = { ...(entry.contact || {}), personalEmails: found.personalEmails || [], workEmails: found.workEmails || [], emails: found.emails || [], phones: found.phones, masked: false };
  entry.contactRevealed = Date.now();
  await accounts.setJSON(`c/${uid}/${candidateId}`, entry);
  return { found: true, contact: entry.contact, charged: CONTACT_COST, balance: balanceOf(acct) };
}

// ---- Message drafts ----------------------------------------------------------------------

const Draft = z.object({
  subject: z.string().describe("Email subject line, under 60 characters. Empty for LinkedIn."),
  body: z.string().describe("The message itself."),
});

const SYSTEM = `You write first-touch recruiting outreach that real people reply to.
Rules: warm, specific and brief. Open with why this person stood out, using one or two concrete details from
their background that genuinely match the role. Say what the role is in one sentence (title, team or company type,
location or remote). End with one easy ask (a 15-minute call this week). No hype, no clichés ("rockstar", "ninja",
"exciting opportunity"), no exclamation marks, no emojis, no fabricated facts. Never mention scores, fit ratings,
"our system", AI, data providers or how their profile was found. Use their first name. Sign off with the recruiter's
first name. If the company is described but not named, describe it rather than inventing a name.`;

export async function draftMessage({ accounts, user, candidateId, projectId, channel = "email", recruiter = {} }) {
  const uid = uidOf(user);
  const entry = await getJSON(accounts, `c/${uid}/${candidateId}`);
  if (!entry) throw new OutreachError("That candidate isn't in your account.", 404);
  const pid = projectId || entry.projects?.[entry.projects.length - 1]?.projectId || entry.projects?.[entry.projects.length - 1]?.runId;
  const project = pid ? await getProject(accounts, user, pid) : null;
  const item = project?.items?.find((x) => x.profile.id === candidateId);
  const job = project?.job || {};
  const p = entry.profile || {};
  const e = item?.evaluation || {};
  const note = project?.shortlisted?.[candidateId]?.note;
  const first = String(p.name || "").split(/\s+/)[0] || "there";
  const me = String(recruiter.name || "").split(/\s+/)[0] || "";
  const linkedin = channel === "linkedin";

  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) {
    const role = job.title || project?.title || "a role we're hiring for";
    const body = `Hi ${first},\n\nYour work as ${p.title || "a"}${p.company ? ` at ${p.company}` : ""} caught my eye. We're hiring a ${role}${job.location ? ` in ${job.location}` : ""} and your background looks like a strong match.\n\nWould you be open to a 15-minute call this week?\n\n${me || "Best"}`;
    return { subject: linkedin ? "" : `${role}: quick question`, body, channel };
  }

  const brief = [
    `Channel: ${linkedin ? "LinkedIn message (max 600 characters, no subject)" : "Email (subject + body, 80-140 words)"}`,
    `Recruiter: ${recruiter.name || "the recruiter"}${recruiter.company ? `, ${recruiter.company}` : ""}`,
    "",
    "ROLE",
    `Title: ${job.title || project?.title || ""}`,
    job.location ? `Location: ${job.location}${job.arrangement ? ` (${job.arrangement})` : ""}` : "",
    job.company ? `Company: ${job.company}` : "",
    job.description ? `About the role: ${job.description}` : "",
    job.compensation ? `Pay: ${job.compensation}` : "",
    "",
    "CANDIDATE",
    `Name: ${p.name}`,
    `Now: ${p.title || ""}${p.company ? ` at ${p.company}` : ""}`,
    p.location ? `Location: ${p.location}` : "",
    (p.experience || []).slice(0, 4).map((x) => `- ${x.title || ""} at ${x.company || ""} (${x.start || "?"} to ${x.end || "?"})`).join("\n"),
    e.strengths?.length ? `Why they fit: ${e.strengths.join("; ")}` : "",
    e.headline ? `Summary: ${e.headline}` : "",
    note ? `Recruiter's note: ${note}` : "",
  ].filter(Boolean).join("\n");
  const out = await extractStructured({ system: SYSTEM, user: brief, schema: Draft });
  return { subject: linkedin ? "" : out.subject, body: out.body, channel };
}
