// Reaching out to candidates.
//
// 1. Contact info: an on-demand lookup (People Data Labs first, then FullEnrich as a backup)
//    for one candidate the account already owns. It costs the recruiter 1 credit, but only when a real email or phone comes back.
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
// personal email or phone. Add a provider by appending an adapter here (and its API key in
// Netlify); nothing else changes. Which provider answered is kept internally, never shown.
//
// A provider either answers at once (find) or runs in the background (start + check). Background
// lookups are remembered in the shared cache as "pending", and the Reach out sheet asks again
// every few seconds until they finish.
const FE_URL = "https://app.fullenrich.com/api/v2/contact/enrich/bulk";
const PENDING_GIVE_UP_MS = 10 * 60e3; // a background lookup still running after this is abandoned
const CHECK_EVERY_MS = 5000; // don't ask a background provider more often than this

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
  {
    // FullEnrich: a waterfall of 20+ sources with verified emails and mobiles. Takes ~1 minute.
    // Only personal emails and phones are requested (work emails aren't used for outreach), and
    // it only bills for what it finds.
    name: "fullenrich",
    enabled: () => !!process.env.FULLENRICH_API_KEY,
    async start({ pdlId, name, company, linkedin }) {
      const parts = String(name || "").trim().split(/\s+/);
      const person = { enrich_fields: ["contact.personal_emails", "contact.phones"] };
      if (linkedin) person.linkedin_url = linkedin;
      if (parts.length > 1 && company) Object.assign(person, { first_name: parts[0], last_name: parts.slice(1).join(" "), company_name: company });
      if (!person.linkedin_url && !person.company_name) return null; // not enough to look them up
      const res = await fetch(FE_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.FULLENRICH_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: `Prospectly ${String(pdlId).slice(-8)}`, data: [person] }),
        signal: AbortSignal.timeout(15000),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.enrichment_id) throw new Error(`fullenrich start failed (${res.status} ${d.code || ""})`);
      return { id: d.enrichment_id };
    },
    async check(job) {
      const res = await fetch(`${FE_URL}/${encodeURIComponent(job.id)}`, {
        headers: { Authorization: `Bearer ${process.env.FULLENRICH_API_KEY}` }, signal: AbortSignal.timeout(15000),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 400 && /in_progress/.test(d.code || "")) return { done: false };
      if (!res.ok) throw new Error(`fullenrich check failed (${res.status} ${d.code || ""})`);
      if (["CREATED", "IN_PROGRESS"].includes(d.status)) return { done: false };
      if (d.status !== "FINISHED") throw new Error(`fullenrich enrichment ${d.status}`);
      return { done: true, result: fullEnrichContact(d.data?.[0]?.contact_info) };
    },
  },
];

export function fullEnrichContact(ci = {}) {
  const ok = (e) => e?.email && !/^INVALID/.test(e.status || "");
  const personal = [];
  for (const e of [ci.most_probable_personal_email, ...(ci.personal_emails || [])]) {
    const v = ok(e) && String(e.email).toLowerCase();
    if (v && !personal.includes(v)) personal.push(v);
  }
  const rank = { MOBILE: 0, VOIP: 1, UNKNOWN: 2 };
  const phones = [];
  for (const ph of [ci.most_probable_phone, ...(ci.phones || [])].filter(Boolean)
    .filter((x) => x.number && x.line_type !== "LANDLINE" && x.line_status !== "INACTIVE")
    .sort((x, y) => (rank[x.line_type] ?? 2) - (rank[y.line_type] ?? 2))) {
    if (!phones.includes(ph.number)) phones.push(ph.number);
  }
  return { personalEmails: personal.slice(0, 3), workEmails: [], emails: personal.slice(0, 3), phones: phones.slice(0, 2), masked: false };
}

// Runs the waterfall from where it left off. Returns a final result, or { pending } while a
// background provider is still working (the caller stores it and asks again later).
async function lookup(pdlId, profile, contact, prior = null) {
  if (process.env.DEMO_MODE === "true") {
    const slug = String(pdlId).slice(-6).toLowerCase();
    return { personalEmails: [`candidate.${slug}@example.com`], workEmails: [`c.${slug}@currentjob.example`], emails: [`candidate.${slug}@example.com`, `c.${slug}@currentjob.example`], phones: ["+1 555 010 0199"], masked: false, provider: "demo" };
  }
  const active = PROVIDERS.filter((p) => p.enabled());
  if (!active.length) throw new OutreachError("Contact lookups aren't set up yet.", 503);
  const who = { pdlId, name: profile?.name, company: profile?.company, linkedin: contact?.linkedin };
  const carry = { masked: false, workOnly: [], failed: false, ...(prior?.carry || {}) };
  let i = 0;

  const take = (p, r) => {
    if (hasContact(r)) return { ...r, masked: false, provider: p.name };
    if ((r?.workEmails || []).length) carry.workOnly = r.workEmails;
    carry.masked = carry.masked || !!r?.masked;
    return null;
  };

  if (prior) {
    const p = active.find((x) => x.name === prior.provider);
    i = active.indexOf(p) + 1;
    if (p) {
      try {
        if (Date.now() - prior.startedAt > PENDING_GIVE_UP_MS) throw new Error("timed out");
        if (Date.now() - (prior.checkedAt || 0) < CHECK_EVERY_MS) return { pending: prior };
        const c = await p.check(prior.job);
        if (!c.done) return { pending: { ...prior, checkedAt: Date.now() } };
        const hit = take(p, c.result);
        if (hit) return hit;
      } catch (err) {
        carry.failed = true;
        console.error(`contact provider ${p.name}:`, err.message);
      }
    }
  }

  for (; i < active.length; i++) {
    const p = active[i];
    try {
      if (p.start) {
        const job = await p.start(who);
        if (job) return { pending: { provider: p.name, job, startedAt: Date.now(), checkedAt: Date.now(), carry } };
        continue;
      }
      const hit = take(p, await p.find(who));
      if (hit) return hit;
    } catch (err) {
      carry.failed = true;
      console.error(`contact provider ${p.name}:`, err.message);
    }
  }
  if (carry.failed && !carry.masked && !carry.workOnly.length) throw new OutreachError("Contact lookup is temporarily unavailable. No credit was used. Please try again.", 503);
  return { personalEmails: [], workEmails: carry.workOnly, emails: carry.workOnly, phones: [], masked: carry.masked };
}

export async function revealContact({ accounts, cache, user, candidateId }) {
  const uid = uidOf(user);
  if (!candidateId || String(candidateId).length > 200) throw new OutreachError("Unknown candidate.");
  const entry = await getJSON(accounts, `c/${uid}/${candidateId}`);
  if (!entry) throw new OutreachError("That candidate isn't in your account.", 404);
  if (entry.contactRevealed && hasContact(entry.contact)) return { found: true, contact: entry.contact, charged: 0 };

  // Shared cache first; otherwise look them up (only if they could pay for a hit).
  const key = `x/${candidateId}`;
  let found = cache ? await getJSON(cache, key) : null;
  if (found?.error) found = null;
  const stale = found?.masked && Date.now() - (found.fetchedAt || 0) > MASKED_RETRY_DAYS * 864e5;
  if (!found || stale || found.pending) {
    const prior = found?.pending || null;
    if (!prior) {
      const acct = await getAccount(accounts, user);
      if (balanceOf(acct) < CONTACT_COST) throw new OutreachError("You need 1 credit to get contact info. Buy credits to continue.", 402);
    }
    let r;
    try {
      r = await lookup(candidateId, entry.profile, entry.contact, prior);
    } catch (err) {
      if (prior && cache) await cache.setJSON(key, { error: true, fetchedAt: Date.now() });
      throw err;
    }
    if (r.pending) {
      if (cache && r.pending !== prior) await cache.setJSON(key, { pending: r.pending });
      return { found: false, pending: true, charged: 0, message: "Checking more sources. This can take up to a minute." };
    }
    found = { ...r, fetchedAt: Date.now() };
    if (cache) await cache.setJSON(key, found);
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
