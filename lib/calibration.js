// Team feedback -> scoring. When a recruiter searches again for a job, the people their hiring
// manager and teammates said Yes / No to (with comments), and the people the recruiter added to
// the project themselves, are given to the AI ranker as calibration examples.

import { getProject } from "./accounts.js";
import { projectFeedback } from "./share.js";

const MAX_EACH = 5;

function describe(item) {
  const p = item.profile || {};
  const past = (p.experience || []).slice(1, 4).map((x) => [x.title, x.company].filter(Boolean).join(" at ")).filter(Boolean);
  return [
    [p.title, p.company].filter(Boolean).join(" at ") || "Candidate",
    p.years_experience != null ? `${p.years_experience} yrs` : "",
    p.location || "",
    (p.skills || []).slice(0, 6).join(", "),
    past.length ? `before: ${past.join("; ")}` : "",
  ].filter(Boolean).join(" · ");
}

// Returns { text, yes, no } (text is empty when there's nothing to learn from yet).
export async function buildCalibration(store, user, projectId) {
  if (!store || !projectId) return { text: "", yes: 0, no: 0 };
  const project = await getProject(store, user, projectId).catch(() => null);
  if (!project?.items?.length) return { text: "", yes: 0, no: 0 };
  const fb = await projectFeedback(store, user, projectId).catch(() => ({}));
  const byId = new Map(project.items.map((x) => [x.profile.id, x]));
  const yes = [], no = [];
  for (const [id, f] of Object.entries(fb)) {
    const item = byId.get(id);
    if (!item) continue;
    const said = f.comments.filter((c) => c.comment).map((c) => `${c.name}: "${c.comment.slice(0, 200)}"`).join("; ");
    const line = `- ${describe(item)}${said ? ` (${said})` : ""}`;
    if (f.yes > f.no) yes.push(line);
    else if (f.no > f.yes) no.push(line);
  }
  // The recruiter's own picks count as positive examples too.
  for (const [id, s] of Object.entries(project.shortlisted || {})) {
    if (fb[id]) continue;
    const item = byId.get(id);
    if (item) yes.push(`- ${describe(item)} (added by the recruiter${s.note ? `: "${s.note.slice(0, 200)}"` : ""})`);
  }
  const Y = yes.slice(0, MAX_EACH), N = no.slice(0, MAX_EACH);
  if (!Y.length && !N.length) return { text: "", yes: 0, no: 0 };
  const text = [
    "TEAM FEEDBACK ON EARLIER CANDIDATES FOR THIS SAME JOB",
    "The hiring team reviewed earlier candidates. Use this to calibrate: score people who resemble the 'wanted' examples",
    "higher and people who resemble the 'not a fit' examples lower, for the reasons given. Treat comments as the team's",
    "real preferences, but still judge every candidate on their own record. Never favor or penalize anyone on protected",
    "characteristics (age, gender, ethnicity, etc.) or proxies for them.",
    Y.length ? `Wanted:\n${Y.join("\n")}` : "",
    N.length ? `Not a fit:\n${N.join("\n")}` : "",
  ].filter(Boolean).join("\n");
  return { text, yes: Y.length, no: N.length };
}
