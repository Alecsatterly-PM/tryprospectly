// Accounts: each recruiter's credits, the candidates they've unlocked and their sourcing
// projects. Kept in one key/value store ("accounts" in Netlify Blobs, a local folder in dev).
//
//   a/<user>               { email, granted, used, ledger[] }      credits
//   e/<email>              <user id>                               lookup for admins
//   ci/<user>              [summary, ...]                          all candidates (for the list + search)
//   c/<user>/<profile>     { profile, contact, projects[] }        one candidate, kept forever
//   pi/<user>              [project summary, ...]                  projects list
//   p/<user>/<run>         { job, shortlist, ... }                 one project with its candidates
//
// Billing: a candidate costs 1 credit the first time it's shown to an account, whether
// Prospectly bought the profile for this search or already had it. After that it's theirs.

import { hiringCompanyOf, normCo, domainFromPosting } from "./companies.js";

const LEDGER_MAX = 500;
const starter = () => Math.max(0, Number(process.env.STARTER_CREDITS ?? 10) || 0);
const uidOf = (user) => user?.id || "local";

async function getJSON(store, key, fallback) {
  const v = await store.get(key, { type: "json" }).catch(() => null);
  return v ?? fallback;
}

export async function getAccount(store, user) {
  const uid = uidOf(user);
  let acct = await getJSON(store, `a/${uid}`, null);
  if (!acct) {
    acct = { userId: uid, email: user?.email || null, granted: starter(), used: 0, createdAt: Date.now(), ledger: [] };
    if (acct.granted) acct.ledger.push({ at: Date.now(), delta: acct.granted, reason: "Welcome credits" });
    // Create only if it still doesn't exist (two first requests at once must not both grant).
    const created = store.createJSON ? await store.createJSON(`a/${uid}`, acct) : (await store.setJSON(`a/${uid}`, acct), true);
    if (!created) return getJSON(store, `a/${uid}`, acct);
    if (acct.email) await store.setJSON(`e/${acct.email.toLowerCase()}`, uid);
  }
  return acct;
}

// Change an account's credits safely. With Supabase this is one locked database step, so
// purchases, unlocks and admin grants happening at the same moment can't overwrite each other.
// used > 0 spends, granted > 0 adds. requireBalance refuses to go below zero (code "insufficient").
// ref (e.g. a Stripe id) makes it apply once. Returns the updated account, or null for a duplicate.
export async function applyCredits(store, uid, { used = 0, granted = 0, reason, ref = null, requireBalance = false, extra = {} }) {
  if (store.credit) {
    const out = await store.credit(uid, { used, granted, reason, ref, requireBalance, extra });
    return out?.duplicate ? null : out;
  }
  // Local / Netlify Blobs: read, change, write.
  const acct = await getJSON(store, `a/${uid}`, null);
  if (!acct) throw Object.assign(new Error("No account found."), { status: 404, code: "no_account" });
  if (ref && (acct.ledger || []).some((x) => x.ref === ref)) return null;
  if (requireBalance && balanceOf(acct) + granted - used < 0) throw Object.assign(new Error("Not enough credits."), { code: "insufficient" });
  acct.granted = (acct.granted || 0) + granted;
  acct.used = (acct.used || 0) + used;
  acct.ledger = [...(acct.ledger || []), { at: Date.now(), delta: granted - used, reason, ...extra, ...(ref ? { ref } : {}) }].slice(-LEDGER_MAX);
  await store.setJSON(`a/${uid}`, acct);
  return acct;
}

// Update non-credit fields on an account (Stripe customer, auto top-up settings) without
// touching credits: only the given top-level fields change.
export async function patchAccount(store, uid, fields) {
  if (store.patchJSON) return store.patchJSON(`a/${uid}`, fields);
  const acct = (await getJSON(store, `a/${uid}`, null)) || {};
  const next = { ...acct, ...fields };
  await store.setJSON(`a/${uid}`, next);
  return next;
}

export const balanceOf = (acct) => Math.max(0, (acct.granted || 0) - (acct.used || 0));

export function publicAccount(acct) {
  return { balance: balanceOf(acct), used: acct.used || 0, granted: acct.granted || 0, ledger: (acct.ledger || []).slice(-50).reverse() };
}

export async function ownedIds(store, user) {
  const list = await getJSON(store, `ci/${uidOf(user)}`, []);
  return new Set(list.map((c) => c.id));
}

// Projects are jobs. Every search for the same job adds its results to one project, and the
// recruiter picks who to add to the project's shortlist (with an optional note).
export const PROJECT_ID = /^[\w-]{8,64}$/;

// Where each candidate is in a job's pipeline. Contacted and Replied are set by the recruiter:
// Prospectly drafts messages but doesn't send them, so it never assumes either.
export const STAGES = ["suggested", "shortlisted", "contacted", "replied", "passed"];
const IN_PIPELINE = new Set(["shortlisted", "contacted", "replied"]);
// Jobs saved before stages: added people are Shortlisted, everyone else Suggested.
export const stageOf = (p, cid) => p?.stages?.[cid]?.stage || (p?.shortlisted?.[cid] ? "shortlisted" : "suggested");
const stageCounts = (p) => {
  const c = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const id of Object.keys(p.items || {})) c[stageOf(p, id)]++;
  return c;
};

function projectSummary(p) {
  const items = Object.values(p.items || {});
  return {
    id: p.id, title: p.title, location: p.location || null, arrangement: p.arrangement || null,
    createdAt: p.createdAt, updatedAt: p.updatedAt || p.createdAt, searches: (p.searches || []).length,
    candidates: items.length, shortlisted: Object.keys(p.shortlisted || {}).length, stageCounts: stageCounts(p),
    strong: items.filter((x) => x.evaluation?.verdict === "strong").length,
    good: items.filter((x) => x.evaluation?.verdict === "good").length,
    best: items.reduce((m, x) => Math.max(m, x.evaluation?.fit_score ?? 0), 0) || null,
    source: sourceOf(p.job),
    company: hiringCompanyOf(p.job),
    company_domain: p.job?.company_domain || (hiringCompanyOf(p.job) ? domainFromPosting(p.job?.sourceUrl) : null) || null,
    // Added candidates first, then the best fits.
    faces: [...items]
      .sort((a, b) => (p.shortlisted?.[b.profile.id] ? 1 : 0) - (p.shortlisted?.[a.profile.id] ? 1 : 0) || (b.evaluation?.fit_score ?? 0) - (a.evaluation?.fit_score ?? 0))
      .slice(0, 5).map((x) => ({ name: x.profile.name, added: !!p.shortlisted?.[x.profile.id] })),
  };
}

// "greenhouse:stripe:123" -> { kind: "ats", ats: "greenhouse" }; link imports, samples, new jobs.
function sourceOf(job = {}) {
  const ref = String(job?.source || "");
  const m = ref.match(/^(greenhouse|lever|smartrecruiters|ashby|workable|recruitee):/);
  if (m) return { kind: "ats", ats: m[1], label: job.sourceKind || null, url: job.sourceUrl || null };
  if (/linkedin/i.test(job?.sourceKind || "") || /linkedin\.com/i.test(job?.sourceUrl || "")) return { kind: "linkedin", label: "LinkedIn", url: job.sourceUrl || null };
  if (job?.sourceUrl) return { kind: "link", label: job.sourceKind || "Job link", url: job.sourceUrl };
  if (/^Workday /.test(ref) || /sample/i.test(job?.sourceKind || "")) return { kind: "sample", label: "Sample requisition" };
  if (/pasted/i.test(job?.sourceKind || "")) return { kind: "text", label: "Pasted description" };
  return { kind: "new", label: "New job" };
}

// Earlier projects were one per search, with a plain shortlist array.
function normalizeProject(p) {
  if (!p) return null;
  if (!p.items && Array.isArray(p.shortlist)) {
    p.items = Object.fromEntries(p.shortlist.map((s) => [s.profile.id, { ...s, runId: p.id }]));
    p.searches = [{ runId: p.id, at: p.createdAt, count: p.shortlist.length }];
    delete p.shortlist;
  }
  p.items ||= {};
  p.shortlisted ||= {};
  p.stages ||= {};
  p.notes ||= {};
  p.searches ||= [];
  return p;
}

async function saveProject(store, uid, project) {
  await store.setJSON(`p/${uid}/${project.id}`, project);
  const list = (await getJSON(store, `pi/${uid}`, [])).filter((x) => x.id !== project.id);
  list.unshift(projectSummary(project));
  list.sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
  await store.setJSON(`pi/${uid}`, list);
}

// After a search: add its results to the job's project and charge for first-time candidates.
export async function recordSearch(store, user, { runId, projectId, job, result }) {
  const uid = uidOf(user);
  const now = Date.now();
  const shortlist = result.shortlist || [];
  if (!shortlist.length) return { charged: 0, newIds: [], addedIds: [], balance: balanceOf(await getAccount(store, user)) };
  const pid = PROJECT_ID.test(projectId || "") ? projectId : runId;

  const project = normalizeProject(await getJSON(store, `p/${uid}/${pid}`, null)) || { id: pid, createdAt: now, items: {}, shortlisted: {}, searches: [] };
  Object.assign(project, { title: job.title, location: job.location || null, arrangement: job.arrangement || null, job, updatedAt: now });
  project.searches.push({ runId, at: now, count: shortlist.length });
  const before = new Set(Object.keys(project.items));
  const added = shortlist.map((s) => s.profile.id).filter((id) => !before.has(id));
  for (const s of shortlist) project.items[s.profile.id] = { ...s, runId, at: now };
  if (result.insights) project.insights = result.insights;

  const index = await getJSON(store, `ci/${uid}`, []);
  const byId = new Map(index.map((c) => [c.id, c]));
  const fresh = [];
  for (const s of shortlist) {
    const p = s.profile;
    if (!byId.has(p.id)) fresh.push(p.id);
    const entry = (await getJSON(store, `c/${uid}/${p.id}`, null)) || { id: p.id, firstSeenAt: now, projects: [] };
    entry.profile = p;
    entry.contact = s.contact;
    if (s.github) entry.github = s.github;
    entry.lastSeenAt = now;
    const prev = entry.projects.find((x) => (x.projectId || x.runId) === pid) || {};
    entry.projects = [
      ...entry.projects.filter((x) => (x.projectId || x.runId) !== pid),
      { ...prev, projectId: pid, runId, title: job.title, at: now, fit_score: s.evaluation.fit_score, verdict: s.evaluation.verdict, headline: s.evaluation.headline },
    ];
    await store.setJSON(`c/${uid}/${p.id}`, entry);
    byId.set(p.id, {
      ...(byId.get(p.id) || {}),
      id: p.id, name: p.name, title: p.title, company: p.company, company_domain: p.company_domain || null, location: p.location,
      path: careerPath(p),
      skills: (p.skills || []).slice(0, 12), linkedin: s.contact?.linkedin || null,
      firstSeenAt: entry.firstSeenAt, lastSeenAt: now, projects: entry.projects.length,
      best: Math.max(...entry.projects.map((x) => x.fit_score)), lastProject: job.title,
    });
  }
  await store.setJSON(`ci/${uid}`, [...byId.values()]);
  await saveProject(store, uid, project);

  let acct = await getAccount(store, user);
  if (fresh.length) {
    acct = (await applyCredits(store, uid, { used: fresh.length, reason: `Unlocked ${fresh.length} candidate${fresh.length === 1 ? "" : "s"}: ${job.title}`, ref: `unlock:${uid}:${runId}`, extra: { runId } })) || (await getAccount(store, user));
  }
  return { charged: fresh.length, newIds: fresh, addedIds: added, balance: balanceOf(acct), projectId: pid };
}

// Add a candidate to (or remove from) a project's shortlist, with an optional note.
export async function setShortlisted(store, user, { projectId, candidateId, add = true, note, stage }) {
  const uid = uidOf(user);
  if (!candidateId || String(candidateId).length > 200) throw Object.assign(new Error("Invalid request."), { status: 400 });
  let project = PROJECT_ID.test(projectId || "") ? normalizeProject(await getJSON(store, `p/${uid}/${projectId}`, null)) : null;
  if (!project?.items[candidateId]) {
    // The page's project id can be stale (results restored from an earlier session, or the job
    // was switched). Fall back to the latest project this candidate was found for.
    const entry = await getJSON(store, `c/${uid}/${candidateId}`, null);
    const last = [...(entry?.projects || [])].sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    const pid = last?.projectId || last?.runId;
    if (pid && pid !== projectId) project = normalizeProject(await getJSON(store, `p/${uid}/${pid}`, null));
  }
  if (!project) throw Object.assign(new Error("Project not found."), { status: 404 });
  if (!project.items[candidateId]) throw Object.assign(new Error("That candidate isn't in this project."), { status: 404 });
  const cleanNote = typeof note === "string" ? note.trim().slice(0, 1000) : undefined;
  if (stage !== undefined && !STAGES.includes(stage)) throw Object.assign(new Error("Unknown stage."), { status: 400 });
  const current = stageOf(project, candidateId);
  // add=true (the Shortlist button, or saving a note) keeps anyone already further along.
  const next = stage || (add ? (IN_PIPELINE.has(current) ? current : "shortlisted") : "suggested");
  if (next !== current || !project.stages[candidateId]) project.stages[candidateId] = { stage: next, at: Date.now() };
  if (cleanNote !== undefined) project.notes[candidateId] = cleanNote;
  if (IN_PIPELINE.has(next)) {
    const prev = project.shortlisted[candidateId] || { addedAt: Date.now() };
    const n = cleanNote !== undefined ? cleanNote : project.notes[candidateId] ?? prev.note;
    project.shortlisted[candidateId] = { ...prev, ...(n !== undefined ? { note: n } : {}), updatedAt: Date.now() };
  } else {
    delete project.shortlisted[candidateId];
  }
  add = IN_PIPELINE.has(next);
  project.updatedAt = Date.now();
  await saveProject(store, uid, project);
  // Mirror onto the candidate so their profile shows it too.
  const entry = await getJSON(store, `c/${uid}/${candidateId}`, null);
  if (entry) {
    entry.projects = entry.projects.map((x) => ((x.projectId || x.runId) === project.id
      ? { ...x, shortlisted: !!add, stage: next, note: project.notes[candidateId] ?? (add ? project.shortlisted[candidateId].note || "" : "") } : x));
    await store.setJSON(`c/${uid}/${candidateId}`, entry);
  }
  return { projectId: project.id, candidateId, stage: next, shortlisted: add ? project.shortlisted[candidateId] : null, count: Object.keys(project.shortlisted).length, stageCounts: stageCounts(project) };
}

// Add someone you've already unlocked to another job, as Shortlisted. Free: no new profile is
// bought. They weren't scored for this job, so they carry no fit score until a search for it
// screens them.
export async function addToProject(store, user, { projectId, candidateId, candidateIds }) {
  const uid = uidOf(user);
  const ids = [...new Set(candidateIds ? [].concat(candidateIds) : [candidateId])].filter(Boolean);
  if (!PROJECT_ID.test(projectId || "") || !ids.length || ids.length > 200 || ids.some((id) => String(id).length > 200)) throw Object.assign(new Error("Invalid request."), { status: 400 });
  const project = normalizeProject(await getJSON(store, `p/${uid}/${projectId}`, null));
  if (!project) throw Object.assign(new Error("Job not found."), { status: 404 });
  const now = Date.now();
  const results = [];
  const touched = new Map();
  // One read and one write of the job for the whole batch, so adds can't overwrite each other.
  for (const id of ids) {
    const entry = await getJSON(store, `c/${uid}/${id}`, null);
    if (!entry?.profile) { if (ids.length === 1) throw Object.assign(new Error("That person isn't in your account."), { status: 404 }); continue; }
    const already = !!project.items[id];
    if (!already) {
      project.items[id] = {
        profile: entry.profile, contact: entry.contact || {}, ...(entry.github ? { github: entry.github } : {}),
        evaluation: { fit_score: null, verdict: null, headline: "Added from People: not scored for this job yet", rationale: "", strengths: [], gaps: [] },
        runId: "manual", at: now, manual: true,
      };
    }
    const before = stageOf(project, id);
    if (!IN_PIPELINE.has(before)) project.stages[id] = { stage: "shortlisted", at: now };
    const stage = stageOf(project, id);
    project.shortlisted[id] ||= { addedAt: now };
    if (!entry.projects.some((x) => (x.projectId || x.runId) === project.id)) {
      entry.projects.push({ projectId: project.id, runId: "manual", title: project.title, at: now, fit_score: null, verdict: null, headline: "Added from People", shortlisted: true, stage });
      touched.set(id, entry);
    }
    results.push({ candidateId: id, stage, added: !already, moved: before !== stage });
  }
  project.updatedAt = now;
  await saveProject(store, uid, project);
  for (const [id, entry] of touched) await store.setJSON(`c/${uid}/${id}`, entry);
  if (touched.size) {
    // Keep the People list's "In N jobs" count current.
    const index = await getJSON(store, `ci/${uid}`, []);
    for (const c of index) if (touched.has(c.id)) c.projects = touched.get(c.id).projects.length;
    await store.setJSON(`ci/${uid}`, index);
  }
  const counts = stageCounts(project);
  if (!candidateIds && results.length === 1) return { projectId: project.id, ...results[0], stageCounts: counts };
  return {
    projectId: project.id, results, stageCounts: counts,
    added: results.filter((r) => r.added).length,
    shortlisted: results.filter((r) => r.moved).length,
    already: results.filter((r) => !r.moved).length,
  };
}

export async function listProjects(store, user, companies = null) {
  const list = await listProjectsRaw(store, user);
  // Feedback from shared links that the recruiter hasn't looked at yet.
  const { unseenFeedback } = await import("./share.js");
  await Promise.all(list.map(async (x) => { x.newFeedback = await unseenFeedback(store, uidOf(user), x.id).catch(() => 0); }));
  if (companies) {
    // Jobs saved before logos: find the hiring company's website (not saved; cheap to redo).
    const missing = list.filter((x) => !x.company_domain);
    const names = missing.map((x) => x.company || hiringCompanyOf(x.source?.label ? { sourceKind: x.source.label } : {})).filter(Boolean);
    if (names.length) {
      const m = await companies.lookup(names).catch(() => new Map());
      for (const x of missing) {
        x.company = x.company || hiringCompanyOf(x.source?.label ? { sourceKind: x.source.label } : {});
        if (x.company) x.company_domain = m.get(normCo(x.company)) || null;
      }
    }
  }
  return list;
}
async function listProjectsRaw(store, user) {
  const uid = uidOf(user);
  const list = await getJSON(store, `pi/${uid}`, []);
  const current = (x) => "faces" in x && "company" in x && "stageCounts" in x;
  if (list.every(current)) return list;
  const fresh = [];
  for (const x of list) {
    if (current(x)) { fresh.push(x); continue; }
    const p = normalizeProject(await getJSON(store, `p/${uid}/${x.id}`, null));
    fresh.push(p ? projectSummary(p) : x);
  }
  await store.setJSON(`pi/${uid}`, fresh);
  return fresh;
}
export async function getProject(store, user, id) {
  const p = normalizeProject(await getJSON(store, `p/${uidOf(user)}/${id}`, null));
  if (!p) return null;
  const items = Object.values(p.items).sort((a, b) => (b.evaluation?.fit_score ?? 0) - (a.evaluation?.fit_score ?? 0));
  const insights = p.insights ? { ...p.insights, sample: undefined } : null;
  const stages = Object.fromEntries(Object.keys(p.items).map((id) => [id, stageOf(p, id)]));
  const notes = Object.fromEntries(Object.keys(p.items).map((id) => [id, p.notes[id] ?? p.shortlisted[id]?.note ?? ""]).filter(([, n]) => n));
  return { ...projectSummary(p), job: p.job, insights, insightsAt: p.updatedAt, shortlisted: p.shortlisted, stages, notes, items };
}
// The job/project plus the feedback reviewers left on its shared link (for the recruiter).
export async function getProjectWithFeedback(store, user, id) {
  const p = await getProject(store, user, id);
  if (!p) return null;
  const { projectFeedback, unseenFeedback, markFeedbackSeen } = await import("./share.js");
  const feedback = await projectFeedback(store, user, id);
  const newFeedback = await unseenFeedback(store, uidOf(user), id);
  if (newFeedback) await markFeedbackSeen(store, uidOf(user), id).catch(() => {});
  return { ...p, feedback, newFeedback };
}
// Previous employers (newest first, not the current one), for the "Previously" logo strip.
export function careerPath(p) {
  const cur = String(p?.company || "").toLowerCase();
  const seen = new Set([cur]);
  const out = [];
  for (const e of p?.experience || []) {
    const name = String(e.company || "").trim();
    const k = name.toLowerCase();
    if (!name || seen.has(k)) continue;
    seen.add(k);
    out.push({ c: name, d: e.company_domain || null });
    if (out.length === 4) break;
  }
  return out;
}

export async function listCandidates(store, user, companies = null) {
  const uid = uidOf(user);
  const list = await getJSON(store, `ci/${uid}`, []);
  // Candidates saved before the career path was kept: fill it in once from their saved profile.
  const missing = list.filter((c) => !Array.isArray(c.path));
  if (missing.length) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(8, missing.length) }, async () => {
      while (i < missing.length) {
        const c = missing[i++];
        const entry = await getJSON(store, `c/${uid}/${c.id}`, null);
        c.path = entry?.profile ? careerPath(entry.profile) : [];
        if (!c.company_domain && entry?.profile?.company_domain) c.company_domain = entry.profile.company_domain;
      }
    }));
    await store.setJSON(`ci/${uid}`, list);
  }
  // Websites for logos, from the shared company directory (not saved: it keeps improving).
  if (companies) {
    const names = [];
    for (const c of list) { if (c.company && !c.company_domain) names.push(c.company); for (const x of c.path || []) if (!x.d) names.push(x.c); }
    if (names.length) {
      const m = await companies.lookup(names).catch(() => new Map());
      for (const c of list) {
        if (c.company && !c.company_domain) c.company_domain = m.get(normCo(c.company)) || null;
        for (const x of c.path || []) if (!x.d) x.d = m.get(normCo(x.c)) || null;
      }
    }
  }
  return list;
}
export async function getCandidate(store, user, id, library = null, companies = null, ghCache = null) {
  const entry = await getJSON(store, `c/${uidOf(user)}/${id}`, null);
  if (!entry) return null;
  // Candidates saved before company websites were kept: fill them in from the library copy.
  if (library && entry.profile && (entry.profile.company_domain === undefined || entry.profile.company_linkedin === undefined)) {
    const raw = await library.get(`p/${id}`, { type: "json" }).catch(() => null);
    if (raw) {
      const { compactProfile } = await import("./pdl.js");
      const fresh = compactProfile(raw);
      entry.profile = { ...entry.profile, company_domain: fresh.company_domain, company_linkedin: fresh.company_linkedin, experience: fresh.experience, education: fresh.education };
    }
  }
  if (companies && entry.profile) await companies.fill(entry.profile).catch(() => {});
  // GitHub activity: refreshed weekly from the shared cache (also covers candidates found earlier).
  if (entry.contact?.github && ghCache) {
    const { githubActivity } = await import("./github.js");
    const g = await githubActivity(entry.contact.github, ghCache).catch(() => null);
    if (g?.found) entry.github = g;
  }
  const { visibleContact } = await import("./outreach.js");
  const { reveal, ...rest } = entry;
  return { ...rest, contact: visibleContact(entry) };
}

// Add (or remove, with a negative amount) credits by email or user id. Used by the admin page
// and by Stripe payments; with a `ref` (e.g. a Stripe Checkout Session id) it applies once.
export async function grantCredits(store, { email, userId, amount, note, ref }) {
  const n = Math.round(Number(amount));
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 100000) throw Object.assign(new Error("Enter a credit amount."), { status: 400 });
  if (ref && (await getJSON(store, `g/${ref}`, null))) return { duplicate: true, ref };
  const uid = userId || (email ? await getJSON(store, `e/${String(email).trim().toLowerCase()}`, null) : null);
  if (!uid) throw Object.assign(new Error("No account with that email yet. They need to sign in once first."), { status: 404 });
  let acct = await getJSON(store, `a/${uid}`, null);
  if (!acct && ref) acct = await getAccount(store, { id: uid }); // paid before ever opening the app
  if (!acct) throw Object.assign(new Error("No account found."), { status: 404 });
  acct = await applyCredits(store, uid, { granted: n, reason: note || (n > 0 ? "Credits added" : "Credits removed"), ref: ref || null });
  if (!acct) return { duplicate: true, ref };
  if (ref) await store.setJSON(`g/${ref}`, { at: Date.now(), userId: uid, amount: n });
  return { email: acct.email, userId: uid, ...publicAccount(acct) };
}

export async function listAccounts(store) {
  const { blobs } = await store.list({ prefix: "a/" });
  const out = [];
  for (const { key } of blobs) {
    const a = await getJSON(store, key, null);
    if (a) out.push({ userId: a.userId, email: a.email, balance: balanceOf(a), used: a.used || 0, granted: a.granted || 0, createdAt: a.createdAt });
  }
  return out.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
}
