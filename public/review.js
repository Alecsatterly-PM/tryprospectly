// Shared feedback page: a hiring manager or teammate votes on a job's candidates (no account).
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const token = location.pathname.split("/").filter(Boolean)[1] || new URLSearchParams(location.search).get("t") || "";
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  let rid = store.get("pl_rid");
  if (!rid) { rid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join(""); store.set("pl_rid", rid); }
  $("#name").value = store.get("pl_reviewer") || "";
  $("#name").addEventListener("input", () => store.set("pl_reviewer", $("#name").value.trim()));

  const LABEL = { yes: "Yes", maybe: "Maybe", no: "No" };
  const ICON = { yes: "👍", maybe: "🤔", no: "👎" };
  let data = null;
  const fmt = (d) => (d ? String(d).slice(0, 4) : "");

  function mine(c) { return c.feedback.find((f) => f.rid === rid) || null; }
  function progress() {
    const done = data.candidates.filter((c) => mine(c)?.vote).length;
    $("#progress").textContent = `${done} of ${data.candidates.length} reviewed`;
  }

  function card(c) {
    const me = mine(c);
    const others = c.feedback.filter((f) => f.rid !== rid);
    return `<article class="rv-card" data-id="${esc(c.id)}">
      <div class="rv-head">
        ${c.fit != null ? `<span class="rv-score v-${esc(c.verdict || "")}" title="Fit score">${esc(c.fit)}</span>` : ""}
        <div>
          <h2>${esc(c.name)}</h2>
          <div class="rv-role">${esc(c.title || "")}${c.company ? ` · <span class="co-name">${window.coLogo?.(c.company, c.company_domain) || ""}<strong>${esc(c.company)}</strong></span>` : ""}</div>
          <div class="muted sm">${[c.location, c.years != null ? `${c.years} yrs experience` : ""].filter(Boolean).map(esc).join(" · ")}${c.linkedin ? ` · <a href="${esc(c.linkedin)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ""}</div>
        </div>
      </div>
      ${c.headline ? `<p class="rv-headline">${esc(c.headline)}</p>` : ""}
      ${c.rationale ? `<p class="rv-why">${esc(c.rationale)}</p>` : ""}
      <details class="rv-more"><summary>Strengths, gaps and background</summary>
        ${c.strengths.length ? `<h4>Strengths</h4><ul>${c.strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${c.gaps.length ? `<h4>Gaps to ask about</h4><ul>${c.gaps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${c.experience.length ? `<h4>Experience</h4><ul>${c.experience.map((j) => `<li>${esc(j.title || "")}${j.company ? ` · ${esc(j.company)}` : ""} <span class="muted">${esc(fmt(j.start))}${j.start || j.end ? "–" : ""}${esc(j.end === "present" ? "now" : fmt(j.end))}</span></li>`).join("")}</ul>` : ""}
        ${c.education.length ? `<h4>Education</h4><ul>${c.education.map((d) => `<li>${esc(d.school || "")}${d.degrees.length ? ` · ${esc(d.degrees.join(", "))}` : ""}</li>`).join("")}</ul>` : ""}
      </details>
      <div class="rv-vote" role="group" aria-label="Your verdict on ${esc(c.name)}">
        ${["yes", "maybe", "no"].map((v) => `<button type="button" class="rv-v ${v}${me?.vote === v ? " on" : ""}" data-vote="${v}" aria-pressed="${me?.vote === v}">${ICON[v]} ${LABEL[v]}</button>`).join("")}
      </div>
      <textarea class="rv-comment" rows="1" maxlength="1000" placeholder="Comment (optional): what stands out, what you'd ask them…">${esc(me?.comment || "")}</textarea>
      <div class="rv-status muted sm" aria-live="polite"></div>
      ${others.length ? `<div class="rv-others">${others.map((f) => `<div><b>${esc(f.name)}</b> ${f.vote ? `${ICON[f.vote]} ${LABEL[f.vote]}` : ""}${f.comment ? `: ${esc(f.comment)}` : ""}</div>`).join("")}</div>` : ""}
    </article>`;
  }

  async function save(cardEl, patch) {
    const name = $("#name").value.trim();
    const status = cardEl.querySelector(".rv-status");
    if (!name) { status.textContent = "Add your name at the top first."; $("#name").focus(); return false; }
    const c = data.candidates.find((x) => x.id === cardEl.dataset.id);
    status.textContent = "Saving…";
    try {
      const r = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, candidateId: c.id, name, rid, comment: cardEl.querySelector(".rv-comment").value, vote: mine(c)?.vote, ...patch }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't save.");
      c.feedback = d.feedback;
      status.textContent = "Saved";
      setTimeout(() => { if (status.textContent === "Saved") status.textContent = ""; }, 1800);
      progress();
      return true;
    } catch (e) { status.textContent = e.message; return false; }
  }

  $("#list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-vote]");
    if (!b) return;
    const el = b.closest(".rv-card");
    if (await save(el, { vote: b.dataset.vote })) {
      el.querySelectorAll("[data-vote]").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    }
  });
  $("#list").addEventListener("focusout", (e) => {
    const ta = e.target.closest(".rv-comment");
    if (!ta) return;
    const el = ta.closest(".rv-card");
    const c = data.candidates.find((x) => x.id === el.dataset.id);
    if ((mine(c)?.comment || "") !== ta.value.trim() && ta.value.trim()) save(el, {});
  });
  // Comments save a moment after typing stops (phones don't always fire blur), and before leaving.
  const timers = new Map();
  function saveCommentSoon(el, delay = 900) {
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => {
      timers.delete(el);
      const c = data.candidates.find((x) => x.id === el.dataset.id);
      const text = el.querySelector(".rv-comment").value.trim();
      if (text && (mine(c)?.comment || "") !== text) save(el, {});
    }, delay));
  }
  $("#list").addEventListener("input", (e) => {
    const ta = e.target.closest(".rv-comment");
    if (!ta) return;
    ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight}px`;
    saveCommentSoon(ta.closest(".rv-card"));
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") for (const el of [...timers.keys()]) saveCommentSoon(el, 0);
  });

  fetch(`/api/review?token=${encodeURIComponent(token)}`, { cache: "no-store" })
    .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "This link isn't available."); return d; })
    .then((d) => {
      data = d;
      document.title = `${d.job.title} · Candidate feedback`;
      $("#jobTitle").textContent = d.job.title;
      $("#jobMeta").textContent = [d.job.company, d.job.location, d.job.arrangement && d.job.arrangement[0].toUpperCase() + d.job.arrangement.slice(1), `${d.candidates.length} candidate${d.candidates.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
      if (d.job.description) $("#jobDesc").textContent = d.job.description; else $("#briefBox").classList.add("hidden");
      $("#list").innerHTML = d.candidates.map(card).join("") || `<p class="muted">No candidates on this list yet.</p>`;
      $("#loading").classList.add("hidden"); $("#page").classList.remove("hidden");
      progress();
    })
    .catch((e) => { $("#loading").classList.add("hidden"); $("#error").classList.remove("hidden"); $("#errorText").textContent = e.message; });
})();
