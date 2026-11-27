// "Share for feedback": a private link to a job's candidates for a hiring manager or teammates,
// and how their feedback shows up for the recruiter.
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ICON = { yes: "👍", maybe: "🤔", no: "👎" };
  const LABEL = { yes: "Yes", maybe: "Maybe", no: "No" };

  // Compact tally for a candidate row/card: "👍 2  🤔 1"
  window.feedbackChip = (f) => {
    if (!f || !(f.yes || f.maybe || f.no || f.comments?.length)) return "";
    const who = f.comments.map((c) => `${c.name}: ${c.vote ? LABEL[c.vote] : "comment"}${c.comment ? ` ("${c.comment.slice(0, 80)}")` : ""}`).join("\n");
    return `<span class="fb-chip" title="${esc(who)}">${["yes", "maybe", "no"].filter((v) => f[v]).map((v) => `${ICON[v]} ${f[v]}`).join("  ") || "💬"}</span>`;
  };
  // Full list for a profile.
  window.feedbackBlock = (f) => {
    if (!f?.comments?.length) return "";
    return `<div class="fb-block">${f.comments.map((c) => `<div class="fb-row"><b>${esc(c.name)}</b>${c.vote ? `<span class="fb-vote ${c.vote}">${ICON[c.vote]} ${LABEL[c.vote]}</span>` : ""}${c.comment ? `<p>${esc(c.comment)}</p>` : ""}</div>`).join("")}</div>`;
  };

  const wrap = document.createElement("div");
  wrap.className = "ro-wrap sh-wrap hidden";
  wrap.innerHTML = `
    <div class="ro-scrim" data-sclose></div>
    <div class="ro-sheet sh-sheet" role="dialog" aria-modal="true" aria-labelledby="shTitle">
      <button type="button" class="ro-x" data-sclose aria-label="Close">×</button>
      <h2 id="shTitle">Share for feedback</h2>
      <p class="muted sh-sub">Send this private link to the hiring manager or teammates. They can say <b>Yes</b>, <b>Maybe</b> or <b>No</b> on each candidate and leave comments, without signing up. Their feedback shows on this job and on the candidate cards.</p>
      <p class="muted sm">It shows the candidates you've added to this job's project (or all results if you haven't added any), with why they fit. Contact details and your notes stay private.</p>
      <div id="shBody"></div>
      <p class="muted sm" id="shStatus" aria-live="polite"></p>
    </div>`;
  document.body.appendChild(wrap);
  const $ = (s) => wrap.querySelector(s);
  let projectId = null;
  const post = async (action) => {
    const r = await fetch("/api/me/share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, action, name: window.__USER?.profile?.full_name || "" }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Something went wrong.");
    return d;
  };
  function render(s) {
    $("#shBody").innerHTML = s.active
      ? `<div class="sh-link"><input id="shUrl" readonly value="${esc(s.url)}" aria-label="Feedback link" /><button type="button" class="btn-primary" id="shCopy">Copy link</button></div>
         <div class="sh-acts">${navigator.share ? `<button type="button" class="btn-secondary" id="shNative">Share…</button>` : ""}<span class="ro-grow"></span><button type="button" class="text-btn" id="shOff">Turn off link</button></div>`
      : `<button type="button" class="btn-primary btn-block" id="shCreate">Create feedback link</button>`;
  }
  window.openShareFeedback = async (id, title) => {
    projectId = id;
    $("#shTitle").textContent = title ? `Share “${title}” for feedback` : "Share for feedback";
    $("#shBody").innerHTML = ""; $("#shStatus").textContent = "Loading…";
    wrap.classList.remove("hidden"); document.body.classList.add("ro-locked");
    try { render(await post("status")); $("#shStatus").textContent = ""; } catch (e) { $("#shStatus").textContent = e.message; }
  };
  const close = () => { wrap.classList.add("hidden"); document.body.classList.remove("ro-locked"); };
  wrap.addEventListener("click", async (e) => {
    if (e.target.closest("[data-sclose]")) return close();
    const id = e.target.id;
    try {
      if (id === "shCreate") { render(await post("create")); $("#shStatus").textContent = "Link ready. Anyone with it can view and give feedback."; }
      if (id === "shCopy") { await navigator.clipboard.writeText($("#shUrl").value).catch(() => $("#shUrl").select()); $("#shStatus").textContent = "Link copied."; }
      if (id === "shNative") await navigator.share({ title: "Candidate feedback", url: $("#shUrl").value }).catch(() => {});
      if (id === "shOff" && confirm("Turn off this link? Anyone who has it won't be able to open it. Feedback already given is kept.")) { render(await post("revoke")); $("#shStatus").textContent = "Link turned off. Create a new one any time."; }
    } catch (err) { $("#shStatus").textContent = err.message; }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !wrap.classList.contains("hidden")) close(); });
})();
