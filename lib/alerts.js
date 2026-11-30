// New-match alerts: opt in per job and Prospectly searches it again once a week, adds
// anyone new to Suggested, and tells you in Activity and by email. Each alert has a weekly
// credit cap (maxNew): it never unlocks more new people than that in one run, and people
// you've already unlocked cost nothing. Stored at al/<uid>/<projectId>.
//
// Runs: a scheduled function (netlify/functions/alerts-due.mts) claims due alerts and hands
// each to a background function with a one-time token (alq/<token>), which runs the search.

import { randomBytes } from "node:crypto";
import { PROJECT_ID, getAccount, balanceOf } from "./accounts.js";
import { logActivity } from "./activity.js";

export const WEEK_MS = 7 * 24 * 3600e3;
export const MAX_CAP = 25;
export const DEFAULT_CAP = 5;
const TOKEN_TTL_MS = 30 * 60e3;
const uidOf = (user) => (typeof user === "string" ? user : user?.id || "local");
async function getJSON(store, key, fallback = null) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? fallback; }
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const clampCap = (n) => Math.max(1, Math.min(MAX_CAP, Math.round(Number(n)) || DEFAULT_CAP));

export function publicAlert(a) {
  if (!a) return { enabled: false, maxNew: DEFAULT_CAP, nextRunAt: null, lastRunAt: null, last: null };
  return { enabled: !!a.enabled, title: a.title || null, maxNew: a.maxNew || DEFAULT_CAP, nextRunAt: a.enabled ? a.nextRunAt || null : null, lastRunAt: a.lastRunAt || null, last: a.last || null };
}

export async function getAlert(store, user, projectId) {
  if (!PROJECT_ID.test(projectId || "")) throw bad("Invalid job.");
  return publicAlert(await getJSON(store, `al/${uidOf(user)}/${projectId}`));
}

// Every job's alert for this user, for the jobs list.
export async function listAlerts(store, user) {
  const uid = uidOf(user);
  const { blobs } = await store.list({ prefix: `al/${uid}/` });
  const out = {};
  for (const { key } of blobs) {
    const a = await getJSON(store, key);
    if (a?.enabled) out[key.split("/")[2]] = publicAlert(a);
  }
  return out;
}

export async function setAlert(store, user, { projectId, enabled, maxNew }, { now = Date.now() } = {}) {
  const uid = uidOf(user);
  if (!PROJECT_ID.test(projectId || "")) throw bad("Invalid job.");
  const project = await getJSON(store, `p/${uid}/${projectId}`);
  if (!project?.job) throw bad("Job not found.", 404);
  const key = `al/${uid}/${projectId}`;
  const cur = (await getJSON(store, key)) || { createdAt: now };
  const on = enabled === undefined ? !!cur.enabled : !!enabled;
  const next = {
    ...cur,
    enabled: on,
    maxNew: maxNew === undefined ? cur.maxNew || DEFAULT_CAP : clampCap(maxNew),
    email: user?.email || cur.email || null,
    title: project.title,
    updatedAt: now,
    // Turning it on: the first run is a week out (you just searched); keep the date if it was already on.
    nextRunAt: on ? (cur.enabled && cur.nextRunAt ? cur.nextRunAt : now + WEEK_MS) : null,
  };
  await store.setJSON(key, next);
  return publicAlert(next);
}

// Called by the scheduler: alerts that are due get pushed a week out (so a slow or failed
// run never fires twice) and a one-time token for the background run.
export async function claimDueAlerts(store, { now = Date.now(), limit = 50 } = {}) {
  const { blobs } = await store.list({ prefix: "al/" });
  const claimed = [];
  for (const { key } of blobs) {
    if (claimed.length >= limit) break;
    const a = await getJSON(store, key);
    if (!a?.enabled || !a.nextRunAt || a.nextRunAt > now) continue;
    const [, uid, projectId] = key.split("/");
    await store.setJSON(key, { ...a, nextRunAt: now + WEEK_MS, claimedAt: now });
    const token = randomBytes(24).toString("hex");
    await store.setJSON(`alq/${token}`, { uid, projectId, at: now });
    claimed.push({ token, uid, projectId });
  }
  return claimed;
}

// The background run redeems its token once.
export async function redeemToken(store, token, { now = Date.now() } = {}) {
  if (!/^[a-f0-9]{48}$/.test(String(token || ""))) return null;
  const t = await getJSON(store, `alq/${token}`);
  await store.delete?.(`alq/${token}`)?.catch?.(() => {});
  if (!t || now - (t.at || 0) > TOKEN_TTL_MS) return null;
  return t;
}

// Run one alert: search the job again with a credit cap, then log it and email.
// `execute(runRequest)` runs the search (executeRun bound to the stores); `send` emails.
export async function runAlert(store, { uid, projectId }, { execute, send, origin = "https://tryprospectly.com", now = Date.now() } = {}) {
  const key = `al/${uid}/${projectId}`;
  const a = await getJSON(store, key);
  const project = await getJSON(store, `p/${uid}/${projectId}`);
  if (!a?.enabled || !project?.job) return { skipped: "off" };
  const user = { id: uid, email: a.email || null };
  const balance = balanceOf(await getAccount(store, user));
  const cap = Math.min(a.maxNew || DEFAULT_CAP, balance);
  if (cap < 1) {
    await logActivity(store, uid, { type: "alert", projectId, title: project.title, outcome: "no_credits" });
    await store.setJSON(key, { ...a, lastRunAt: now, last: { at: now, outcome: "no_credits" } });
    return { skipped: "no_credits" };
  }
  const runId = `alert-${now.toString(36)}-${randomBytes(4).toString("hex")}`;
  const options = { projectId, maxNew: cap, shortlistSize: Math.max(10, Number(project.job.shortlistSize) || 10), weights: project.weights || undefined, auto: true };
  const result = await execute({ id: runId, job: project.job, options, user });
  const added = result?.account?.addedIds?.length || 0;
  const charged = result?.account?.charged || 0;
  await store.setJSON(key, { ...(await getJSON(store, key, a)), lastRunAt: now, last: { at: now, outcome: result?.error ? "error" : "done", added, charged, runId } });
  if (result?.error) return { error: result.error };
  if (added > 0 && a.email && send) {
    const mail = alertEmail({ jobTitle: project.title, added, charged, url: `${origin}/jobs?project=${encodeURIComponent(projectId)}` });
    await send({ to: a.email, ...mail }).catch((e) => console.error("alert email", e));
  }
  return { added, charged, runId };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function alertEmail({ jobTitle, added, charged, url }) {
  const subject = `${added} new candidate${added === 1 ? "" : "s"} for ${jobTitle}`;
  const used = charged ? `${charged} credit${charged === 1 ? "" : "s"} used (people you'd already unlocked are free).` : "No credits used: you'd already unlocked everyone new to this job.";
  const html = `<!doctype html><html><body style="margin:0;background:#f3f2ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f2ee;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
<tr><td style="padding:0 8px 18px;font-size:24px;font-weight:800;letter-spacing:-1px;color:#151515;">prospectly<span style="color:#8c1d40;">.</span></td></tr>
<tr><td style="background:#fff;border:1px solid #e7e4dc;border-radius:20px;padding:28px;">
<h1 style="margin:0 0 6px;font-size:21px;line-height:1.3;color:#151515;">${esc(subject)}</h1>
<p style="margin:0 0 16px;color:#55524b;font-size:15px;">Your weekly search found new people. They're waiting in Suggested for you to review.</p>
<p style="margin:0 0 4px;color:#8a867c;font-size:13px;">${esc(used)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px;"><tr><td style="border-radius:999px;background:#151515;"><a href="${esc(url)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;color:#fff;text-decoration:none;">Review candidates</a></td></tr></table>
</td></tr>
<tr><td style="padding:18px 8px 0;font-size:12px;color:#8a867c;">You get this because you turned on weekly alerts for this job. Turn them off in the job on Prospectly.</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${subject}\nYour weekly search found new people. They're waiting in Suggested.\n${used}\n\nReview candidates: ${url}`;
  return { subject, html, text };
}
