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
    await store.setJSON(`a/${uid}`, acct);
    if (acct.email) await store.setJSON(`e/${acct.email.toLowerCase()}`, uid);
  }
  return acct;
}

export const balanceOf = (acct) => Math.max(0, (acct.granted || 0) - (acct.used || 0));

export function publicAccount(acct) {
  return { balance: balanceOf(acct), used: acct.used || 0, granted: acct.granted || 0, ledger: (acct.ledger || []).slice(-50).reverse() };
}

export async function ownedIds(store, user) {
  const list = await getJSON(store, `ci/${uidOf(user)}`, []);
  return new Set(list.map((c) => c.id));
}

// After a search: save its shortlist to the account and charge for first-time candidates.
export async function recordSearch(store, user, { runId, job, result }) {
  const uid = uidOf(user);
  const now = Date.now();
  const index = await getJSON(store, `ci/${uid}`, []);
  const byId = new Map(index.map((c) => [c.id, c]));
  const fresh = [];

  for (const s of result.shortlist || []) {
    const p = s.profile;
    const isNew = !byId.has(p.id);
    if (isNew) fresh.push(p.id);
    const entry = (await getJSON(store, `c/${uid}/${p.id}`, null)) || { id: p.id, firstSeenAt: now, projects: [] };
    entry.profile = p;
    entry.contact = s.contact;
    entry.lastSeenAt = now;
    entry.projects = [
      ...entry.projects.filter((x) => x.runId !== runId),
      { runId, title: job.title, at: now, fit_score: s.evaluation.fit_score, verdict: s.evaluation.verdict, headline: s.evaluation.headline },
    ];
    await store.setJSON(`c/${uid}/${p.id}`, entry);
    const best = Math.max(...entry.projects.map((x) => x.fit_score));
    byId.set(p.id, {
      id: p.id, name: p.name, title: p.title, company: p.company, location: p.location,
      skills: (p.skills || []).slice(0, 12), linkedin: s.contact?.linkedin || null,
      firstSeenAt: entry.firstSeenAt, lastSeenAt: now, projects: entry.projects.length, best,
      lastProject: job.title,
    });
  }
  await store.setJSON(`ci/${uid}`, [...byId.values()]);

  const counts = result.stats?.counts || {};
  if (!(result.shortlist || []).length) return { charged: 0, newIds: [], balance: balanceOf(await getAccount(store, user)) };
  const project = {
    id: runId, title: job.title, location: job.location || null, arrangement: job.arrangement || null,
    createdAt: now, candidates: (result.shortlist || []).length, newCandidates: fresh.length,
    strong: counts.strong || 0, good: counts.good || 0,
  };
  await store.setJSON(`p/${uid}/${runId}`, { ...project, job, shortlist: result.shortlist, stats: result.stats, insights: result.insights || null, plan: result.plan || null });
  const projects = (await getJSON(store, `pi/${uid}`, [])).filter((x) => x.id !== runId);
  projects.unshift(project);
  await store.setJSON(`pi/${uid}`, projects);

  const acct = await getAccount(store, user);
  if (fresh.length) {
    acct.used = (acct.used || 0) + fresh.length;
    acct.ledger = [...(acct.ledger || []), { at: now, delta: -fresh.length, reason: `Unlocked ${fresh.length} candidate${fresh.length === 1 ? "" : "s"}: ${job.title}`, runId }].slice(-LEDGER_MAX);
    await store.setJSON(`a/${uid}`, acct);
  }
  return { charged: fresh.length, newIds: fresh, balance: balanceOf(acct) };
}

export async function listProjects(store, user) {
  return getJSON(store, `pi/${uidOf(user)}`, []);
}
export async function getProject(store, user, id) {
  return getJSON(store, `p/${uidOf(user)}/${id}`, null);
}
export async function listCandidates(store, user) {
  return getJSON(store, `ci/${uidOf(user)}`, []);
}
export async function getCandidate(store, user, id) {
  return getJSON(store, `c/${uidOf(user)}/${id}`, null);
}

// Admin: add (or remove, with a negative amount) credits by email or user id.
export async function grantCredits(store, { email, userId, amount, note }) {
  const n = Math.round(Number(amount));
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 100000) throw Object.assign(new Error("Enter a credit amount."), { status: 400 });
  const uid = userId || (email ? await getJSON(store, `e/${String(email).trim().toLowerCase()}`, null) : null);
  if (!uid) throw Object.assign(new Error("No account with that email yet. They need to sign in once first."), { status: 404 });
  const acct = await getJSON(store, `a/${uid}`, null);
  if (!acct) throw Object.assign(new Error("No account found."), { status: 404 });
  acct.granted = (acct.granted || 0) + n;
  acct.ledger = [...(acct.ledger || []), { at: Date.now(), delta: n, reason: note || (n > 0 ? "Credits added" : "Credits removed") }].slice(-LEDGER_MAX);
  await store.setJSON(`a/${uid}`, acct);
  return { email: acct.email, ...publicAccount(acct) };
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
