// Feedback digests: one email to the recruiter after a reviewer finishes on a shared link
// ("Jordan reviewed 3 candidates for Senior PM: 2 Yes, 1 Maybe"), not an email per click.
// Runs every 10 minutes (netlify/functions/feedback-digest.mts). Sends through Resend
// (RESEND_API_KEY) from hello@tryprospectly.com.

const QUIET_MS = 5 * 60e3; // wait until the reviewer has been quiet this long
const ICON = { yes: "👍", maybe: "🤔", no: "👎" };
const LABEL = { yes: "Yes", maybe: "Maybe", no: "No" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
async function getJSON(store, key) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? null; }

export function digestEmail({ jobTitle, entries, url }) {
  const reviewers = [...new Set(entries.map((e) => e.name))];
  const count = { yes: 0, maybe: 0, no: 0 };
  for (const e of entries) if (e.vote) count[e.vote]++;
  const tally = ["yes", "maybe", "no"].filter((v) => count[v]).map((v) => `${count[v]} ${LABEL[v]}`).join(", ");
  const people = new Set(entries.map((e) => e.candidate)).size;
  const who = reviewers.length === 1 ? reviewers[0] : `${reviewers.slice(0, -1).join(", ")} and ${reviewers.slice(-1)}`;
  const subject = `${who} reviewed ${people} candidate${people === 1 ? "" : "s"} for ${jobTitle}`;
  const rows = entries.map((e) => `<tr><td style="padding:10px 0;border-top:1px solid #ece9e1;font-size:15px;color:#151515;"><b>${esc(e.candidate)}</b>${e.vote ? ` &nbsp;${ICON[e.vote]} ${LABEL[e.vote]}` : ""}<div style="color:#6b675f;font-size:13px;">${esc(e.name)}${e.comment ? `: “${esc(e.comment)}”` : ""}</div></td></tr>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#f3f2ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f2ee;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
<tr><td style="padding:0 8px 18px;font-size:24px;font-weight:800;letter-spacing:-1px;color:#151515;">prospectly<span style="color:#8c1d40;">.</span></td></tr>
<tr><td style="background:#fff;border:1px solid #e7e4dc;border-radius:20px;padding:28px;">
<h1 style="margin:0 0 6px;font-size:21px;line-height:1.3;color:#151515;">${esc(subject)}</h1>
<p style="margin:0 0 16px;color:#55524b;font-size:15px;">${esc(tally || "New comments")}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px;"><tr><td style="border-radius:999px;background:#151515;"><a href="${esc(url)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;color:#fff;text-decoration:none;">Open the job</a></td></tr></table>
<p style="margin:18px 0 0;font-size:13px;color:#8a867c;">Their votes also help Prospectly score new candidates when you search again for this job.</p>
</td></tr>
<tr><td style="padding:18px 8px 0;font-size:12px;color:#8a867c;">You get this because you shared candidates for feedback on Prospectly. Turn the link off in the job to stop new feedback.</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${subject}\n${tally}\n\n${entries.map((e) => `${e.candidate}: ${e.vote ? LABEL[e.vote] : "comment"} (${e.name})${e.comment ? ` "${e.comment}"` : ""}`).join("\n")}\n\nOpen the job: ${url}`;
  return { subject, html, text };
}

export async function sendEmail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.log("feedback digest: RESEND_API_KEY not set, skipping email to", to); return false; }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "Prospectly <hello@tryprospectly.com>", to: [to], subject, html, text }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

export async function sendFeedbackDigests(store, { now = Date.now(), send = sendEmail, origin = process.env.PUBLIC_URL || "https://tryprospectly.com" } = {}) {
  const { blobs } = await store.list({ prefix: "fbn/" });
  const out = [];
  for (const { key } of blobs) {
    const n = await getJSON(store, key);
    if (!n?.pending || now - (n.last || 0) < QUIET_MS) continue;
    const [, uid, projectId] = key.split("/");
    const acct = await getJSON(store, `a/${uid}`);
    const project = await getJSON(store, `p/${uid}/${projectId}`);
    const fb = (await getJSON(store, `fb/${uid}/${projectId}`)) || {};
    const names = new Map(Object.values(project?.items || {}).map((x) => [x.profile?.id, x.profile?.name]));
    const entries = [];
    for (const [cid, byReviewer] of Object.entries(fb)) for (const v of Object.values(byReviewer)) {
      if (v.at > (n.lastSent || 0)) entries.push({ candidate: names.get(cid) || "A candidate", name: v.name, vote: v.vote, comment: v.comment, at: v.at });
    }
    entries.sort((a, b) => a.at - b.at);
    let sent = false;
    if (entries.length && acct?.email) {
      const mail = digestEmail({ jobTitle: project?.title || "your job", entries, url: `${origin}/jobs?project=${encodeURIComponent(projectId)}` });
      try { sent = await send({ to: acct.email, ...mail }); } catch (err) { console.error("feedback digest", err.message); continue; } // retry next run
    }
    // Remember the newest feedback included (not the clock), so nothing in between is skipped.
    const upTo = entries.reduce((m, e) => Math.max(m, e.at || 0), n.lastSent || 0);
    await store.setJSON(key, { ...n, pending: false, lastSent: upTo, ...(sent ? { emailedAt: now } : {}) });
    out.push({ key, entries: entries.length, sent });
  }
  return out;
}
