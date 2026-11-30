// Next Hustle connection: a recruiter links their Next Hustle employer account (OAuth 2.1 with
// PKCE, "hiring" scope: read-only access to their companies' open jobs) and starts a brief from
// one of those jobs or from any live job on Next Hustle.
//
// Prospectly is a public OAuth client described by its own Client ID Metadata Document
// (public/nexthustle-client.json), so there is no client secret. Tokens live at nh/<uid>;
// a sign-in in progress at nhs/<state> for 15 minutes.

import { createHash, randomBytes } from "node:crypto";

export const NH = () => (process.env.NEXTHUSTLE_URL || "https://nexthustle.com").replace(/\/$/, "");
const site = () => (process.env.PUBLIC_URL || "https://tryprospectly.com").replace(/\/$/, "");
export const clientId = () => `${site()}/nexthustle-client.json`;
export const redirectUri = () => `${site()}/api/nexthustle/callback`;
const STATE_TTL_MS = 15 * 60e3;
const uidOf = (user) => (typeof user === "string" ? user : user?.id || "local");
async function getJSON(store, key) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? null; }
const b64 = (buf) => buf.toString("base64url");
export class NhError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; this.userFacing = true; } }

// Start: a link to Next Hustle's consent page, remembered by its state.
export async function startConnect(store, user, { back = "/app?new=1" } = {}, { now = Date.now() } = {}) {
  const state = b64(randomBytes(24));
  const verifier = b64(randomBytes(32));
  const challenge = b64(createHash("sha256").update(verifier).digest());
  const safeBack = /^\/[A-Za-z0-9/_?=&%.-]*$/.test(back) && !back.startsWith("//") ? back : "/app?new=1";
  await store.setJSON(`nhs/${state}`, { uid: uidOf(user), verifier, back: safeBack, at: now });
  const q = new URLSearchParams({ response_type: "code", client_id: clientId(), redirect_uri: redirectUri(), code_challenge: challenge, code_challenge_method: "S256", state, scope: "hiring" });
  return { url: `${NH()}/oauth/authorize?${q}` };
}

async function tokenCall(params, fetchImpl) {
  const res = await fetchImpl(`${NH()}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok && data.access_token ? data : { error: data.error || `http_${res.status}` };
}
const saveTokens = (store, uid, t, prev = {}, now = Date.now()) =>
  store.setJSON(`nh/${uid}`, { access: t.access_token, refresh: t.refresh_token || prev.refresh, exp: now + (Number(t.expires_in) || 3600) * 1000, connectedAt: prev.connectedAt || now });

// Back from Next Hustle: trade the code for tokens. Returns where to send the browser.
export async function finishConnect(store, { code, state, error }, { fetchImpl = fetch, now = Date.now() } = {}) {
  const s = /^[A-Za-z0-9_-]{20,64}$/.test(String(state || "")) ? await getJSON(store, `nhs/${state}`) : null;
  if (s) await store.delete?.(`nhs/${state}`)?.catch?.(() => {});
  const back = s?.back || "/app?new=1";
  const to = (result) => `${back}${back.includes("?") ? "&" : "?"}nh=${result}`;
  if (!s || now - (s.at || 0) > STATE_TTL_MS) return to("expired");
  if (error || !code) return to(error === "access_denied" ? "cancelled" : "error");
  const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), client_id: clientId(), code_verifier: s.verifier }, fetchImpl).catch(() => ({ error: "network" }));
  if (t.error) return to("error");
  await saveTokens(store, s.uid, t, {}, now);
  return to("connected");
}

// A working access token, refreshed when it's about to expire. Null when not connected (any more).
async function accessToken(store, uid, { fetchImpl = fetch, now = Date.now(), force = false } = {}) {
  const c = await getJSON(store, `nh/${uid}`);
  if (!c?.access) return null;
  if (!force && c.exp - now > 60e3) return c.access;
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: c.refresh, client_id: clientId() }, fetchImpl).catch(() => ({ error: "network" }));
  if (t.error === "invalid_grant") { await store.delete?.(`nh/${uid}`); return null; } // disconnected on Next Hustle's side
  if (t.error) throw new NhError("Next Hustle isn't answering right now. Try again in a minute.", 502);
  await saveTokens(store, uid, t, c, now);
  return t.access_token;
}

export async function nhStatus(store, user) {
  const c = await getJSON(store, `nh/${uidOf(user)}`);
  return { connected: !!c?.access, connectedAt: c?.connectedAt || null };
}

export async function disconnect(store, user) {
  await store.delete?.(`nh/${uidOf(user)}`);
  await store.delete?.(`nhc/${uidOf(user)}`);
  return { connected: false };
}

// The companies they hire for on Next Hustle and those companies' open jobs.
export async function companyJobs(store, user, { fetchImpl = fetch, now = Date.now() } = {}) {
  const uid = uidOf(user);
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken(store, uid, { fetchImpl, now, force: attempt > 0 });
    if (!token) return { connected: false, companies: [] };
    const res = await fetchImpl(`${NH()}/api/hiring/jobs`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (res.status === 401) continue;
    if (!res.ok) throw new NhError("Couldn't load your Next Hustle jobs. Try again in a minute.", 502);
    const data = await res.json();
    const out = { connected: true, companies: (data.companies || []).map((c) => ({ id: c.id, name: c.name, domain: c.domain, total: c.total, jobs: (c.jobs || []).map(slimJob) })) };
    await store.setJSON(`nhc/${uid}`, { at: now, companies: out.companies }).catch(() => {});
    return out;
  }
  await store.delete?.(`nh/${uid}`);
  return { connected: false, companies: [] };
}

// The last list we loaded, so the page can show it at once while a fresh one loads.
export async function cachedCompanyJobs(store, user) {
  const uid = uidOf(user);
  const [c, conn] = await Promise.all([getJSON(store, `nhc/${uid}`), getJSON(store, `nh/${uid}`)]);
  return conn?.access && c ? { connected: true, cached: true, cachedAt: c.at, companies: c.companies } : null;
}

const slimJob = (j) => ({ id: j.id, title: j.title, company: j.company, companyDomain: j.companyDomain || null, location: j.location || "", workplace: j.workplace || null, pay: j.pay?.display || null, postedAt: j.postedAt || null, featured: !!j.featured, url: j.url || null });

// Every live job on Next Hustle (its public search). Its search reads "<title> at <company>".
export function searchQuery(q, company = "") {
  const what = String(q || "").trim().slice(0, 150);
  const co = String(company || "").toLowerCase().replace(/[^a-z0-9.&' -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return [what, co ? `at ${co}` : ""].filter(Boolean).join(" ");
}
export async function searchJobs(q, { company = "", fetchImpl = fetch } = {}) {
  const query = searchQuery(q, company);
  if (!query) return { total: 0, jobs: [] };
  const res = await fetchImpl(`${NH()}/api/jobs?${new URLSearchParams({ q: query, limit: "25" })}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new NhError("Next Hustle search isn't answering right now. Try again in a minute.", 502);
  const data = await res.json();
  return { total: data.total || 0, understood: data.understood || [], jobs: (data.jobs || []).map(slimJob) };
}

// One job's full posting, as text the brief importer reads.
export async function jobPosting(id, { fetchImpl = fetch } = {}) {
  if (!/^[\w:.-]{1,200}$/.test(String(id || ""))) throw new NhError("Invalid job.");
  const res = await fetchImpl(`${NH()}/api/jobs/${encodeURIComponent(id)}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404) throw new NhError("That job isn't live on Next Hustle any more.", 404);
  if (!res.ok) throw new NhError("Couldn't read that job from Next Hustle. Try again in a minute.", 502);
  const j = await res.json();
  const text = [
    `Job title: ${j.title}`,
    j.company ? `Company: ${j.company}` : "",
    j.location ? `Location: ${j.location}` : "",
    j.workplace ? `Workplace: ${j.workplace}` : "",
    j.employmentType ? `Employment type: ${j.employmentType}` : "",
    j.pay?.display ? `Pay: ${j.pay.display}` : "",
    j.department ? `Department: ${j.department}` : "",
    "",
    j.description || "",
  ].filter((x) => x !== null).join("\n");
  return { text, job: slimJob(j), companyDomain: j.companyDomain || null };
}
