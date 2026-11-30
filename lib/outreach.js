// Reaching out to candidates.
//
// 1. Contact info, unlocked on demand for one candidate the account already owns. The recruiter
//    chooses what to unlock (personal email, mobile phone, or both); each has its own credit
//    price and is only charged when found. Sources, cheapest first:
//      a. Prospectly's own pool: contact details already found for anyone (shared cache) or
//         already in a purchased profile. Free to Prospectly, still charged to the recruiter.
//      b. People Data Labs person enrich.
//      c. FullEnrich (20+ source waterfall, ~1 minute), asked only for what's still missing.
//    Results are kept in the shared cache so Prospectly never pays twice for the same person,
//    and on the account so the recruiter never pays twice either.
// 2. Message drafts: Claude writes a short, personal email or LinkedIn note from the job brief
//    and why the candidate fits. Free.

import { z } from "zod";
import { contactInfo } from "./pdl.js";
import { extractStructured } from "./claude.js";
import { getAccount, balanceOf, getProject, applyCredits } from "./accounts.js";
import { updateLibrary, mergePdlFresh, mergeFullEnrich, addContact } from "./library.js";
import { getStyle, styleBrief } from "./style.js";

const ENRICH_URL = "https://api.peopledatalabs.com/v5/person/enrich";
const FE_URL = "https://app.fullenrich.com/api/v2/contact/enrich/bulk";
const MASKED_RETRY_DAYS = 7; // try again later in case the data plan gains contact fields
const PENDING_GIVE_UP_MS = 10 * 60e3; // a background lookup still running after this is abandoned
const CHECK_EVERY_MS = 5000; // don't ask a background provider more often than this

// What each unlock costs the recruiter, in credits. Change in Netlify
// (CONTACT_EMAIL_COST / CONTACT_PHONE_COST) without a code change.
export function contactPrices() {
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : d);
  return { email: n(process.env.CONTACT_EMAIL_COST, 1), phone: n(process.env.CONTACT_PHONE_COST, 3) };
}
export const FIELDS = ["email", "phone"];
const KEY = { email: "personalEmails", phone: "phones" };
const has = (c, f) => !!(c?.[KEY[f]] || []).length;

export class OutreachError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.userFacing = true; }
}

const uidOf = (user) => user?.id || "local";
async function getJSON(store, key) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? null; }
const uniq = (a) => [...new Set(a.filter(Boolean))];

// ---- Sources -------------------------------------------------------------------------------
// Each either answers at once (find) or runs in the background (start + check). Background
// lookups are remembered in the shared cache as "pending", and the Reach out sheet asks again
// every few seconds until they finish. Which source answered is kept internally, never shown.
const PROVIDERS = [
  {
    // Profiles Prospectly already bought (the shared library). Free.
    name: "library",
    enabled: (ctx) => !!ctx.profiles,
    async find({ pdlId }, _need, ctx) {
      const raw = await ctx.profiles.get(`p/${pdlId}`, { type: "json" }).catch(() => null);
      ctx.libraryRecord = raw ? contactInfo(raw) : null;
      if (!raw) return null;
      const c = ctx.libraryRecord;
      return { personalEmails: c.personalEmails, workEmails: c.workEmails, phones: c.phones, masked: false };
    },
  },
  {
    // A fresh PDL record. Every candidate already came from PDL and their record is in the
    // library, so this only helps when that copy had contact fields hidden by the data plan, and
    // costs a PDL credit each time. Off until the plan includes contacts (PDL_INCLUDES_CONTACTS).
    name: "pdl",
    enabled: () => !!process.env.PDL_API_KEY && process.env.PDL_INCLUDES_CONTACTS === "true",
    skip: (ctx) => !!ctx.libraryRecord && !ctx.libraryRecord.masked,
    async find({ pdlId }, _need, ctx) {
      const url = `${ENRICH_URL}?${new URLSearchParams({ pdl_id: pdlId, titlecase: "true" })}`;
      const res = await fetch(url, { headers: { "X-Api-Key": process.env.PDL_API_KEY }, signal: AbortSignal.timeout(15000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`pdl contact lookup failed (${res.status})`);
      const record = (await res.json()).data || {};
      // We paid for a full, fresh record: it becomes the person's one library record (keeping
      // anything other sources added), for every user.
      if (record.id) await updateLibrary(ctx?.profiles, pdlId, (old) => mergePdlFresh(old, record)).catch((err) => console.error("library save", err.message));
      const c = contactInfo(record);
      return { personalEmails: c.personalEmails, workEmails: c.workEmails, phones: c.phones, masked: c.masked };
    },
  },
  {
    // FullEnrich bills only for what it finds, so it's asked only for what's still missing.
    name: "fullenrich",
    enabled: () => !!process.env.FULLENRICH_API_KEY,
    async start({ pdlId, name, company, linkedin }, need) {
      const parts = String(name || "").trim().split(/\s+/);
      const person = { enrich_fields: need.map((f) => (f === "email" ? "contact.personal_emails" : "contact.phones")) };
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
    async check(job, ctx, pdlId) {
      const res = await fetch(`${FE_URL}/${encodeURIComponent(job.id)}`, {
        headers: { Authorization: `Bearer ${process.env.FULLENRICH_API_KEY}` }, signal: AbortSignal.timeout(15000),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 400 && /in_progress/.test(d.code || "")) return { done: false };
      if (!res.ok) throw new Error(`fullenrich check failed (${res.status} ${d.code || ""})`);
      if (["CREATED", "IN_PROGRESS"].includes(d.status)) return { done: false };
      if (d.status !== "FINISHED") throw new Error(`fullenrich enrichment ${d.status}`);
      // Merge everything it found into the person's one library record (contact details, plus
      // anything PDL was missing), so nobody pays for it again.
      if (d.data?.[0]) await updateLibrary(ctx?.profiles, pdlId, (old) => (old ? mergeFullEnrich(old, d.data[0]) : null)).catch((err) => console.error("library merge", err.message));
      return { done: true, result: fullEnrichContact(d.data?.[0]?.contact_info) };
    },
  },
];

export function fullEnrichContact(ci = {}) {
  const ok = (e) => e?.email && !/^INVALID/.test(e.status || "");
  const personal = uniq([ci.most_probable_personal_email, ...(ci.personal_emails || [])].filter(ok).map((e) => String(e.email).toLowerCase()));
  const rank = { MOBILE: 0, VOIP: 1, UNKNOWN: 2 };
  const phones = uniq([ci.most_probable_phone, ...(ci.phones || [])].filter(Boolean)
    .filter((x) => x.number && x.line_type !== "LANDLINE" && x.line_status !== "INACTIVE")
    .sort((x, y) => (rank[x.line_type] ?? 2) - (rank[y.line_type] ?? 2)).map((x) => x.number));
  return { personalEmails: personal.slice(0, 3), workEmails: [], phones: phones.slice(0, 2), masked: false };
}

function merge(acc, r) {
  if (!r) return acc;
  return {
    personalEmails: uniq([...(acc.personalEmails || []), ...(r.personalEmails || [])]).slice(0, 3),
    workEmails: uniq([...(acc.workEmails || []), ...(r.workEmails || [])]).slice(0, 2),
    phones: uniq([...(acc.phones || []), ...(r.phones || [])]).slice(0, 2),
    masked: !!(acc.masked || r.masked),
  };
}

// Runs the sources (cheapest first) until every needed field is found or all were tried.
// Returns { acc, failed } when done, or { pending } while a background source is working.
async function lookup(pdlId, profile, contact, need, prior, ctx) {
  const active = PROVIDERS.filter((p) => p.enabled(ctx));
  const who = { pdlId, name: profile?.name, company: profile?.company, linkedin: contact?.linkedin };
  let acc = prior?.acc || { personalEmails: [], workEmails: [], phones: [], masked: false };
  let failed = !!prior?.failed;
  const missing = () => need.filter((f) => !has(acc, f));
  let i = 0;

  if (prior) {
    const p = active.find((x) => x.name === prior.provider);
    i = active.indexOf(p) + 1;
    if (p) {
      try {
        if (Date.now() - prior.startedAt > PENDING_GIVE_UP_MS) throw new Error("timed out");
        if (Date.now() - (prior.checkedAt || 0) < CHECK_EVERY_MS) return { pending: prior };
        const c = await p.check(prior.job, ctx, pdlId);
        if (!c.done) return { pending: { ...prior, checkedAt: Date.now() } };
        acc = merge(acc, c.result);
      } catch (err) {
        failed = true;
        console.error(`contact provider ${p.name}:`, err.message);
      }
    }
  }

  for (; i < active.length && missing().length; i++) {
    const p = active[i];
    try {
      if (p.start) {
        const want = missing();
        const job = await p.start(who, want, ctx);
        if (job) return { pending: { provider: p.name, job, need: want, startedAt: Date.now(), checkedAt: Date.now(), acc, failed } };
        continue;
      }
      if (p.skip?.(ctx)) continue;
      acc = merge(acc, await p.find(who, missing(), ctx));
    } catch (err) {
      failed = true;
      console.error(`contact provider ${p.name}:`, err.message);
    }
  }
  return { acc, failed };
}

// What the account has unlocked for this candidate (older entries unlocked both at once).
function revealOf(entry) {
  if (entry.reveal) return entry.reveal;
  if (entry.contactRevealed) {
    const c = entry.contact || {};
    return { personalEmails: c.personalEmails || [], workEmails: c.workEmails || [], phones: c.phones || [], unlocked: { email: true, phone: true }, notFound: {} };
  }
  return { personalEmails: [], workEmails: [], phones: [], unlocked: {}, notFound: {} };
}

// The contact details a recruiter may see: links from the profile plus what they've unlocked.
export function visibleContact(entry) {
  const r = revealOf(entry);
  const base = entry.contact || {};
  return {
    linkedin: base.linkedin || null, github: base.github || null, twitter: base.twitter || null,
    personalEmails: r.unlocked.email ? r.personalEmails : [],
    phones: r.unlocked.phone ? r.phones : [],
    workEmails: r.workEmails || [],
    emails: r.unlocked.email ? r.personalEmails : [],
    unlocked: r.unlocked, notFound: r.notFound,
    masked: false,
  };
}

// want: ["email"], ["phone"] or both. Charges contactPrices() for each one actually found.
export async function revealContact({ accounts, cache, profiles = null, user, candidateId, want }) {
  const uid = uidOf(user);
  if (!candidateId || String(candidateId).length > 200) throw new OutreachError("Unknown candidate.");
  const entry = await getJSON(accounts, `c/${uid}/${candidateId}`);
  if (!entry) throw new OutreachError("That candidate isn't in your account.", 404);
  const prices = contactPrices();
  const fields = FIELDS.filter((f) => (Array.isArray(want) && want.length ? want : FIELDS).includes(f));
  const reveal = revealOf(entry);
  const toUnlock = fields.filter((f) => !reveal.unlocked[f]);
  if (!toUnlock.length) return { found: true, unlocked: [], missing: [], contact: visibleContact(entry), charged: 0, prices };
  const cost = toUnlock.reduce((s, f) => s + prices[f], 0);

  // The shared pool first; look up only fields nobody has checked yet.
  // Contact details live on the person's one library record; `x/<id>` only remembers lookup state
  // (what's been checked, lookups in progress). Older cache entries may still hold values too.
  const key = `x/${candidateId}`;
  let pool = (cache ? await getJSON(cache, key) : null) || {};
  if (pool.error) pool = {};
  const fromLibrary = async () => {
    const raw = profiles ? await profiles.get(`p/${candidateId}`, { type: "json" }).catch(() => null) : null;
    return raw ? contactInfo(raw) : null;
  };
  let lib = await fromLibrary();
  if (lib) pool = { ...pool, ...merge(pool, { personalEmails: lib.personalEmails, workEmails: lib.workEmails, phones: lib.phones }), masked: !!pool.masked };
  if (pool.fetchedAt && !pool.checked && !pool.pending) {
    // Older cache entries checked both fields at once.
    pool.checked = pool.masked ? {} : { email: pool.fetchedAt, phone: pool.fetchedAt };
  }
  pool.checked = pool.checked || {};
  const staleMasked = pool.masked && Date.now() - (pool.fetchedAt || 0) > MASKED_RETRY_DAYS * 864e5;
  const need = toUnlock.filter((f) => !has(pool, f) && (!pool.checked[f] || staleMasked));

  if (need.length || pool.pending) {
    if (process.env.DEMO_MODE === "true") {
      const slug = String(candidateId).slice(-6).toLowerCase();
      pool = { ...pool, personalEmails: [`candidate.${slug}@example.com`], workEmails: [`c.${slug}@currentjob.example`], phones: ["+1 555 010 0199"], masked: false, checked: { email: Date.now(), phone: Date.now() }, fetchedAt: Date.now() };
    } else {
      const prior = pool.pending || null;
      if (!prior) {
        const acct = await getAccount(accounts, user);
        if (balanceOf(acct) < cost) throw new OutreachError(`You need ${cost} credit${cost === 1 ? "" : "s"} for this. Buy credits to continue.`, 402);
        if (!PROVIDERS.some((p) => p.enabled({ profiles }))) throw new OutreachError("Contact lookups aren't set up yet.", 503);
      }
      const lookingFor = prior?.lookingFor || need;
      const r = await lookup(candidateId, entry.profile, entry.contact, lookingFor, prior, { profiles, cache });
      if (r.pending) {
        if (cache && r.pending !== prior) await cache.setJSON(key, { checked: pool.checked, masked: pool.masked, fetchedAt: pool.fetchedAt, ...(lib ? {} : { personalEmails: pool.personalEmails, workEmails: pool.workEmails, phones: pool.phones }), pending: { ...r.pending, lookingFor } });
        return { found: false, pending: true, charged: 0, message: "Checking more sources. This can take up to a minute." };
      }
      const got = merge(pool, r.acc);
      const checked = { ...pool.checked };
      // A field counts as checked unless a source failed before finding it (then try again later).
      for (const f of lookingFor) if (has(got, f) || !r.failed) checked[f] = Date.now();
      pool = { ...got, checked, fetchedAt: Date.now() };
      delete pool.pending;
      // Anything found that isn't on the library record yet goes onto it (single source of truth).
      if (profiles && (got.personalEmails.length || got.phones.length)) {
        lib = contactInfo((await updateLibrary(profiles, candidateId, (old) => (old ? addContact(old, { personalEmails: got.personalEmails, phones: got.phones }) : null)).catch(() => null)) || {});
      }
      if (cache) {
        const state = { checked: pool.checked, masked: pool.masked, fetchedAt: pool.fetchedAt };
        // Only keep values here when there's no library record to hold them.
        await cache.setJSON(key, lib && (lib.personalEmails.length || lib.phones.length || !(got.personalEmails.length || got.phones.length)) ? state : { ...state, personalEmails: got.personalEmails, workEmails: got.workEmails, phones: got.phones });
      }
      if (r.failed && !toUnlock.some((f) => has(pool, f))) throw new OutreachError("Contact lookup is temporarily unavailable. No credits were used. Please try again.", 503);
    }
  }

  const found = toUnlock.filter((f) => has(pool, f));
  const missing = toUnlock.filter((f) => !has(pool, f));
  const charged = found.reduce((s, f) => s + prices[f], 0);
  let balance;
  if (charged) {
    await getAccount(accounts, user);
    const what = found.map((f) => (f === "email" ? "personal email" : "phone")).join(" + ");
    let acct;
    try {
      acct = await applyCredits(accounts, uid, { used: charged, reason: `Contact (${what}): ${entry.profile?.name || "candidate"}`, requireBalance: true });
    } catch (err) {
      if (err.code === "insufficient") throw new OutreachError(`You need ${charged} credit${charged === 1 ? "" : "s"} for this. Buy credits to continue.`, 402);
      throw err;
    }
    balance = balanceOf(acct);
  }
  const next = { ...reveal, unlocked: { ...reveal.unlocked }, notFound: { ...reveal.notFound } };
  next.workEmails = uniq([...(next.workEmails || []), ...(pool.workEmails || [])]).slice(0, 2);
  for (const f of found) { next.unlocked[f] = Date.now(); next[KEY[f]] = pool[KEY[f]]; delete next.notFound[f]; }
  for (const f of missing) next.notFound[f] = Date.now();
  entry.reveal = next;
  if (found.length) entry.contactRevealed = entry.contactRevealed || Date.now();
  await accounts.setJSON(`c/${uid}/${candidateId}`, entry);

  const label = { email: "personal email", phone: "mobile number" };
  const message = missing.length
    ? `No ${missing.map((f) => label[f]).join(" or ")} found${found.length ? "" : (next.workEmails.length ? ", only their current work email" : "")}. ${missing.length && !found.length ? "No credits were used." : "You weren't charged for it."}`
    : "";
  return { found: found.length > 0, unlocked: found, missing, contact: visibleContact(entry), charged, balance, prices, message };
}

// ---- Message drafts ----------------------------------------------------------------------

// LinkedIn connection notes are capped at 300 characters.
export const LI_MAX = 300;
const LI_TARGET = 270;
// Last resort: drop sentences from the middle until it fits, keeping the opening, the ask and the sign-off.
export function fitLinkedIn(text, signer = "") {
  const t = String(text || "").trim();
  if (t.length <= LI_MAX) return t;
  const sign = signer && t.endsWith(signer) ? signer : "";
  const core = (sign ? t.slice(0, -sign.length) : t).trim();
  const sentences = core.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g)?.map((x) => x.trim()).filter(Boolean) || [core];
  const join = (arr) => [arr.join(" "), sign].filter(Boolean).join(sign && arr.length ? " " : "");
  let keep = sentences.slice();
  while (keep.length > 2 && join(keep).length > LI_MAX) keep.splice(keep.length - 2, 1); // drop the sentence before the ask
  let out = join(keep);
  if (out.length > LI_MAX) out = `${out.slice(0, LI_MAX - 1).replace(/\s+\S*$/, "")}…`;
  return out;
}

const SUBJECT_RULE = "Email subject line, always filled in (even for a LinkedIn note, in case they switch to email): 3-8 words, under 60 characters, specific and plain, naming the role and ideally the place or company, e.g. 'Investment Analyst role at CBRE in Boston'. No clickbait, no 'quick question', no emojis, no exclamation marks.";

const Draft = z.object({
  subject: z.string().describe(SUBJECT_RULE),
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
  const style = await getStyle(accounts, user).catch(() => null);

  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) {
    const role = job.title || project?.title || "a role we're hiring for";
    const hi = (style?.guide.match(/Starts with "([^ "<]+)/) || [])[1] || "Hi";
    const body = `${hi} ${first},\n\nYour work as ${p.title || "a"}${p.company ? ` at ${p.company}` : ""} caught my eye. We're hiring a ${role}${job.location ? ` in ${job.location}` : ""} and your background looks like a strong match.\n\nWould you be open to a 15-minute call this week?\n\n${me || "Best"}`;
    return { subject: `${role}${job.location ? ` in ${job.location}` : ""}`.slice(0, 60), body, channel };
  }

  const brief = [
    linkedin
      ? `Channel: LinkedIn connection note. HARD LIMIT: the whole body, sign-off included, must be under ${LI_TARGET} characters (LinkedIn cuts notes at ${LI_MAX}). One short paragraph: why them (one detail), the role in a few words, the ask, first-name sign-off. No subject. This limit overrides any length in the writing style.`
      : "Channel: Email (subject + body, 80-140 words)",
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
    styleBrief(style, channel),
  ].filter(Boolean).join("\n");
  let out = await extractStructured({ system: SYSTEM, user: brief, schema: Draft, tier: "standard" });
  if (linkedin && out.body.trim().length > LI_MAX) {
    // Too long for a connection note: ask once for a shorter version, then make sure it fits.
    out = await extractStructured({ system: SYSTEM, user: `${brief}\n\nThis draft is ${out.body.trim().length} characters, too long for LinkedIn. Rewrite it under ${LI_TARGET} characters, keeping the most specific detail and the ask:\n\n${out.body}`, schema: Draft, tier: "standard" }).catch(() => out);
  }
  const body = linkedin ? fitLinkedIn(out.body, me) : out.body;
  return { subject: out.subject || defaultSubject(job, project), body, channel };
}

function defaultSubject(job = {}, project = null) {
  const role = job.title || project?.title || "A role";
  const where = job.company || job.location || "";
  return `${role}${where ? ` ${job.company ? "at" : "in"} ${where}` : ""}`.slice(0, 60);
}

// A subject line for a message the recruiter wrote (or edited) themselves.
const SubjectOnly = z.object({ subject: z.string().describe(SUBJECT_RULE) });
export async function draftSubject({ accounts, user, candidateId, projectId, body = "" }) {
  const uid = uidOf(user);
  const entry = await getJSON(accounts, `c/${uid}/${candidateId}`);
  if (!entry) throw new OutreachError("That candidate isn't in your account.", 404);
  const pid = projectId || entry.projects?.[entry.projects.length - 1]?.projectId || entry.projects?.[entry.projects.length - 1]?.runId;
  const project = pid ? await getProject(accounts, user, pid) : null;
  const job = project?.job || {};
  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) return { subject: defaultSubject(job, project) };
  const text = String(body || "").slice(0, 4000);
  const out = await extractStructured({
    system: "You write the subject line for a recruiter's first email to a candidate. Match the message: name the role, and the company or place if the message does. Never invent facts that aren't in the message or the role.",
    user: [`Role: ${job.title || project?.title || ""}${job.location ? `, ${job.location}` : ""}${job.company ? `, ${job.company}` : ""}`, text ? `Message:\n${text}` : "No message written yet."].join("\n\n"),
    schema: SubjectOnly,
  }).catch(() => null);
  return { subject: out?.subject || defaultSubject(job, project) };
}
