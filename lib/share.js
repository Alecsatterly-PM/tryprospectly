// Share a job's candidates for feedback: the recruiter creates a private link, and a hiring
// manager or teammates (no account needed) vote Yes / Maybe / No and comment on each person.
// Votes come back to the recruiter on the job and the candidate cards.
//
// Accounts store:
//   share/<token>              { uid, projectId, title, createdAt, revoked }
//   shr/<uid>/<projectId>      <token>                         the job's current link
//   fb/<uid>/<projectId>       { <candidateId>: { <reviewerId>: { name, vote, comment, at } } }
// Reviewers never see contact details, the recruiter's notes or credits.

import { randomBytes } from "node:crypto";
import { getProject } from "./accounts.js";
import { logActivity } from "./activity.js";

export const VOTES = ["yes", "maybe", "no"];
const uidOf = (user) => user?.id || "local";
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

export class ShareError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.userFacing = true; }
}
async function getJSON(store, key) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? null; }

// The job's link (made the first time). Turning it off and on again makes a new link.
// The recruiter's first name, shown to reviewers ("sent to Alec").
const firstName = (n) => String(n || "").trim().split(/\s+/)[0].slice(0, 40) || null;

export async function createShare(store, user, projectId, origin, ownerName = null) {
  const uid = uidOf(user);
  const project = await getProject(store, user, projectId);
  if (!project) throw new ShareError("Job not found.", 404);
  let token = await getJSON(store, `shr/${uid}/${projectId}`);
  const cur = token ? await getJSON(store, `share/${token}`) : null;
  if (!cur || cur.revoked) {
    token = randomBytes(18).toString("base64url");
    await store.setJSON(`share/${token}`, { uid, projectId, title: project.title, owner: firstName(ownerName || user?.name), createdAt: Date.now(), revoked: false });
    await store.setJSON(`shr/${uid}/${projectId}`, token);
  } else if ((ownerName || user?.name) && cur.owner !== firstName(ownerName || user?.name)) {
    await store.setJSON(`share/${token}`, { ...cur, owner: firstName(ownerName || user?.name) });
  }
  return { token, url: `${String(origin || "").replace(/\/$/, "")}/review/${token}`, active: true };
}

export async function shareStatus(store, user, projectId, origin) {
  const token = await getJSON(store, `shr/${uidOf(user)}/${projectId}`);
  const cur = token ? await getJSON(store, `share/${token}`) : null;
  return cur && !cur.revoked ? { token, url: `${String(origin || "").replace(/\/$/, "")}/review/${token}`, active: true } : { active: false };
}

export async function revokeShare(store, user, projectId) {
  const token = await getJSON(store, `shr/${uidOf(user)}/${projectId}`);
  const cur = token ? await getJSON(store, `share/${token}`) : null;
  if (cur) await store.setJSON(`share/${token}`, { ...cur, revoked: true, revokedAt: Date.now() });
  return { active: false };
}

async function openShare(store, token) {
  if (!TOKEN.test(String(token || ""))) throw new ShareError("This link isn't valid.", 404);
  const s = await getJSON(store, `share/${token}`);
  if (!s || s.revoked) throw new ShareError("This link has been turned off. Ask the recruiter for a new one.", 404);
  return s;
}

// What a reviewer sees: the candidates added to the job's project (or all results if none were
// added), with the reasons they fit. No contact details, notes or anything account-related.
export async function reviewView(store, token, companies = null) {
  const s = await openShare(store, token);
  const project = await getProject(store, { id: s.uid }, s.projectId);
  if (!project) throw new ShareError("This job no longer exists.", 404);
  const added = project.items.filter((x) => project.shortlisted?.[x.profile.id]);
  const items = (added.length ? added : project.items).slice(0, 50);
  // Fill in company/school websites (for logos) that older saved profiles are missing.
  if (companies) await Promise.all(items.map((x) => companies.fill(x.profile).catch(() => {})));
  const fb = (await getJSON(store, `fb/${s.uid}/${s.projectId}`)) || {};
  const job = project.job || {};
  return {
    recruiter: s.owner || null,
    job: { title: project.title, location: project.location, arrangement: project.arrangement, company: job.hiringCompany || null, description: String(job.description || "").slice(0, 1200) },
    scope: added.length ? "added" : "results",
    candidates: items.map((x) => {
      const p = x.profile || {}, e = x.evaluation || {};
      return {
        id: p.id, name: p.name, title: p.title, company: p.company, company_domain: p.company_domain || null, company_linkedin: p.company_linkedin || null, location: p.location,
        years: p.years_experience, linkedin: x.contact?.linkedin || null, license: p.license || null,
        fit: e.fit_score, verdict: e.verdict, headline: e.headline, rationale: e.rationale, strengths: e.strengths || [], gaps: e.gaps || [],
        breakdown: (e.breakdown || []).map((b) => ({ label: b.label, weight: b.weight, grade: b.grade })), penalty: e.penalty || 0, meets_must_haves: e.meets_must_haves,
        experience: (p.experience || []).slice(0, 5).map((j) => ({ title: j.title, company: j.company, company_domain: j.company_domain || null, company_linkedin: j.company_linkedin || null, start: j.start, end: j.end })),
        education: (p.education || []).slice(0, 3).map((d) => ({ school: d.school, school_domain: d.school_domain || null, school_linkedin: d.school_linkedin || null, degrees: d.degrees || [], majors: d.majors || [] })),
        feedback: Object.entries(fb[p.id] || {}).map(([rid, v]) => ({ rid, name: v.name, vote: v.vote, comment: v.comment || "", at: v.at })),
      };
    }),
  };
}

// A reviewer's vote and comment on one candidate (one per reviewer, can be changed).
export async function addFeedback(store, token, { candidateId, vote, comment, name, rid }) {
  const s = await openShare(store, token);
  if (!VOTES.includes(vote) && !String(comment || "").trim()) throw new ShareError("Pick Yes, Maybe or No, or leave a comment.");
  const reviewer = String(name || "").trim().slice(0, 60);
  if (!reviewer) throw new ShareError("Add your name so the recruiter knows who this is from.");
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(String(rid || ""))) throw new ShareError("Something went wrong. Reload the page and try again.");
  const project = await getProject(store, { id: s.uid }, s.projectId);
  if (!project?.items.some((x) => x.profile.id === candidateId)) throw new ShareError("That candidate isn't on this list.", 404);
  const key = `fb/${s.uid}/${s.projectId}`;
  const fb = (await getJSON(store, key)) || {};
  const forCand = fb[candidateId] || {};
  forCand[rid] = { name: reviewer, vote: VOTES.includes(vote) ? vote : forCand[rid]?.vote || null, comment: String(comment ?? forCand[rid]?.comment ?? "").trim().slice(0, 1000), at: Date.now() };
  fb[candidateId] = forCand;
  await store.setJSON(key, fb);
  // Queue a digest email for the recruiter (sent once the reviewer has been quiet for a few minutes).
  const nk = `fbn/${s.uid}/${s.projectId}`;
  const n = (await getJSON(store, nk)) || {};
  await store.setJSON(nk, { ...n, pending: true, last: Date.now(), since: n.pending ? n.since : Date.now() });
  const cand = project.items.find((x) => x.profile.id === candidateId)?.profile;
  await logActivity(store, s.uid, { type: "feedback", projectId: s.projectId, title: project.title, rid, name: reviewer, candidateId, candidate: cand?.name || "", vote: forCand[rid].vote, comment: forCand[rid].comment }).catch((e) => console.error("activity", e));
  return { ok: true, feedback: Object.entries(forCand).map(([id, v]) => ({ rid: id, ...v })) };
}

// How many feedback entries arrived since the recruiter last opened the job.
export async function unseenFeedback(store, uid, projectId) {
  const fb = (await getJSON(store, `fb/${uid}/${projectId}`)) || {};
  const seen = (await getJSON(store, `fbseen/${uid}/${projectId}`)) || 0;
  let n = 0;
  for (const byReviewer of Object.values(fb)) for (const v of Object.values(byReviewer)) if (v.at > seen) n++;
  return n;
}
export const markFeedbackSeen = (store, uid, projectId) => store.setJSON(`fbseen/${uid}/${projectId}`, Date.now());

// For the recruiter: { candidateId: { yes, maybe, no, comments: [{ name, vote, comment, at }] } }
export async function projectFeedback(store, user, projectId) {
  const fb = (await getJSON(store, `fb/${uidOf(user)}/${projectId}`)) || {};
  const out = {};
  for (const [cid, byReviewer] of Object.entries(fb)) {
    const list = Object.values(byReviewer).sort((a, b) => b.at - a.at);
    out[cid] = { yes: 0, maybe: 0, no: 0, comments: list };
    for (const v of list) if (v.vote) out[cid][v.vote]++;
  }
  return out;
}
