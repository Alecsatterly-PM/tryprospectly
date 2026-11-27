// Shared feedback page: a hiring manager or teammate votes on a job's candidates (no account).
// Every vote and comment is saved to the recruiter straight away, and the page says so clearly.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const token = location.pathname.split("/").filter(Boolean)[1] || new URLSearchParams(location.search).get("t") || "";
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  let rid = store.get("pl_rid");
  if (!rid) { rid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join(""); store.set("pl_rid", rid); }
  $("#name").value = store.get("pl_reviewer") || "";

  const LABEL = { yes: "Yes", maybe: "Maybe", no: "No" };
  const ICON = { yes: "👍", maybe: "🤔", no: "👎" };
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  let data = null;
  const unsaved = new Set(); // cards with a comment typed but not saved yet
  const saving = new Set();
  const fmt = (d) => (d ? String(d).slice(0, 4) : "");
  const recruiter = () => data?.recruiter || "the recruiter";
  const reviewer = () => $("#name").value.trim();
  const first = (n) => String(n || "").split(/\s+/)[0];

  function mine(c) { return c.feedback.find((f) => f.rid === rid) || null; }

  function savedLine(c) {
    const me = mine(c);
    if (!me) return "";
    const what = [me.vote ? `${ICON[me.vote]} ${LABEL[me.vote]}` : "", me.comment ? "your comment" : ""].filter(Boolean).join(" and ");
    return `<span class="rv-ok">${CHECK}Saved · ${esc(what)} sent to ${esc(recruiter())}</span>`;
  }

  function card(c) {
    const me = mine(c);
    const others = c.feedback.filter((f) => f.rid !== rid);
    return `<article class="rv-card${me?.vote ? " done" : ""}" data-id="${esc(c.id)}">
      <div class="rv-head">
        ${c.fit != null ? `<button type="button" class="rv-score v-${esc(c.verdict || "")}" data-score aria-label="Fit score ${esc(c.fit)}. See how it was scored">${esc(c.fit)}</button>` : ""}
        <div class="rv-who">
          <h2>${esc(c.name)}</h2>
          ${c.license ? `<div class="rv-lic">${window.licenseBadge?.(c.license) || ""}</div>` : ""}
          <div class="rv-role">${esc(c.title || "")}${c.company ? ` · <span class="co-name">${window.coLogo?.(c.company, c.company_domain) || ""}${window.orgLink ? window.orgLink(c.company, c.company_linkedin, c.company_domain, true) : `<strong>${esc(c.company)}</strong>`}</span>` : ""}</div>
          <div class="muted sm">${[c.location, c.years != null ? `${c.years} yrs experience` : ""].filter(Boolean).map(esc).join(" · ")}${c.linkedin ? ` · <a href="${esc(c.linkedin)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ""}</div>
        </div>
        <span class="rv-done-badge" aria-hidden="true">${CHECK}</span>
      </div>
      ${c.headline ? `<p class="rv-headline">${esc(c.headline)}</p>` : ""}

      ${c.experience.length || c.education.length || c.license ? `<div class="rv-bg">
        ${c.license ? `<h4>License</h4>${window.licenseBlock?.(c.license) || ""}` : ""}
        ${c.experience.length ? `<h4>Experience</h4><ul class="rv-tl">${c.experience.map((j) => `<li>${window.coLogo?.(j.company || "?", j.company_domain, "md") || ""}<div><b>${esc(j.title || "—")}</b>${j.company ? `<span class="muted"> · ${window.orgLink ? window.orgLink(j.company, j.company_linkedin, j.company_domain) : esc(j.company)}</span>` : ""}<div class="muted sm">${esc(fmt(j.start))}${j.start || j.end ? " – " : ""}${esc(j.end === "present" ? "now" : fmt(j.end))}</div></div></li>`).join("")}</ul>` : ""}
        ${c.education.length ? `<h4>Education</h4><ul class="rv-tl">${c.education.map((d) => `<li>${window.coLogo?.(d.school || "?", d.school_domain, "md") || ""}<div><b>${window.orgLink ? window.orgLink(d.school || "—", d.school_linkedin, d.school_domain) : esc(d.school || "—")}</b>${[...d.degrees, ...d.majors].length ? `<div class="muted sm">${esc([...d.degrees, ...d.majors].join(", "))}</div>` : ""}</div></li>`).join("")}</ul>` : ""}
      </div>` : ""}
      ${c.fit != null ? `<button type="button" class="rv-score-link" data-score>How the ${esc(c.fit)} was scored ›</button>` : ""}
      <div class="rv-feedback">
        <p class="rv-q">Would you like to talk to ${esc(first(c.name))}?</p>
        <div class="rv-vote" role="group" aria-label="Your verdict on ${esc(c.name)}">
          ${["yes", "maybe", "no"].map((v) => `<button type="button" class="rv-v ${v}${me?.vote === v ? " on" : ""}" data-vote="${v}" aria-pressed="${me?.vote === v}">${ICON[v]} ${LABEL[v]}</button>`).join("")}
        </div>
        <label class="rv-clabel" for="cm-${esc(c.id)}">Comment for ${esc(recruiter())} <span class="muted">(optional)</span></label>
        <textarea id="cm-${esc(c.id)}" class="rv-comment" rows="3" maxlength="1000" placeholder="What stands out? What would you ask them?">${esc(me?.comment || "")}</textarea>
        <div class="rv-save-row">
          <button type="button" class="rv-save hidden" data-save>Save comment</button>
          <span class="rv-status" aria-live="polite">${savedLine(c)}</span>
        </div>
      </div>
      ${others.length ? `<div class="rv-others"><span class="muted sm">From others on the team</span>${others.map((f) => `<div><b>${esc(f.name)}</b> ${f.vote ? `${ICON[f.vote]} ${LABEL[f.vote]}` : ""}${f.comment ? `: ${esc(f.comment)}` : ""}</div>`).join("")}</div>` : ""}
    </article>`;
  }

  // The bar pinned to the bottom: progress, and whether everything has reached the recruiter.
  function updateBar() {
    if (!data) return;
    const total = data.candidates.length;
    const done = data.candidates.filter((c) => mine(c)?.vote).length;
    const pending = unsaved.size + saving.size;
    $("#progress").textContent = `${done} of ${total} reviewed`;
    const bar = $("#bar");
    bar.classList.remove("hidden");
    bar.classList.toggle("warn", unsaved.size > 0);
    bar.classList.toggle("all", done === total && !pending);
    const name = first(reviewer());
    $("#barText").innerHTML = !reviewer()
      ? `<span>Add your name at the top so ${esc(recruiter())} knows who the feedback is from.</span>`
      : unsaved.size
        ? `<span>You have an unsaved comment. Tap <b>Save comment</b> (it also saves when you tap outside the box).</span>`
        : saving.size
          ? "<span>Saving…</span>"
          : done === total
            ? `${CHECK}<span>Thanks${name ? `, ${esc(name)}` : ""}! Your feedback on all ${total} candidate${total === 1 ? " was" : "s was"} sent to ${esc(recruiter())}.</span>`
            : done
              ? `${CHECK}<span>${done} of ${total} reviewed · everything you've done is saved and sent to ${esc(recruiter())}.</span>`
              : `<span>Reviewing as <b>${esc(reviewer())}</b> · ${total} candidate${total === 1 ? "" : "s"} to go. Feedback saves as you go.</span>`;
  }

  async function save(el, patch) {
    const status = el.querySelector(".rv-status");
    if (!reviewer()) {
      status.innerHTML = `<span class="rv-err">Add your name at the top first.</span>`;
      $("#name").focus(); $("#name").classList.add("need");
      $(".rv-name").scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    const c = data.candidates.find((x) => x.id === el.dataset.id);
    const ta = el.querySelector(".rv-comment");
    saving.add(el); unsaved.delete(el); updateBar();
    status.innerHTML = `<span class="muted">Saving…</span>`;
    try {
      const r = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, candidateId: c.id, name: reviewer(), rid, comment: ta.value, vote: mine(c)?.vote, ...patch }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't save.");
      c.feedback = d.feedback;
      status.innerHTML = savedLine(c);
      el.querySelector("[data-save]").classList.add("hidden");
      el.classList.toggle("done", !!mine(c)?.vote);
      el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 700);
      return true;
    } catch (e) {
      unsaved.add(el);
      status.innerHTML = `<span class="rv-err">Not saved: ${esc(e.message)}</span> <button type="button" class="rv-retry" data-save>Try again</button>`;
      el.querySelector("[data-save]").classList.remove("hidden");
      return false;
    } finally {
      saving.delete(el); updateBar();
    }
  }

  $("#name").addEventListener("input", () => { store.set("pl_reviewer", reviewer()); $("#name").classList.remove("need"); updateBar(); });

  $("#list").addEventListener("click", async (e) => {
    const el = e.target.closest(".rv-card");
    if (!el) return;
    if (e.target.closest("[data-score]")) {
      const c = data.candidates.find((x) => x.id === el.dataset.id);
      if (c) window.openFitScore?.({ name: c.name, job: data.job?.title, evaluation: { ...c, fit_score: c.fit } });
      return;
    }
    const b = e.target.closest("[data-vote]");
    if (b && (await save(el, { vote: b.dataset.vote }))) {
      el.querySelectorAll("[data-vote]").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    }
    if (e.target.closest("[data-save]")) save(el, {});
  });

  // Typing a comment: show "Save comment" and mark it unsaved; it also saves on its own
  // a moment after typing stops or when the box loses focus.
  const timers = new Map();
  function dirty(el) {
    const c = data.candidates.find((x) => x.id === el.dataset.id);
    return (mine(c)?.comment || "") !== el.querySelector(".rv-comment").value.trim();
  }
  $("#list").addEventListener("input", (e) => {
    const ta = e.target.closest(".rv-comment");
    if (!ta) return;
    const el = ta.closest(".rv-card");
    const isDirty = dirty(el);
    el.querySelector("[data-save]").classList.toggle("hidden", !isDirty);
    if (isDirty) { unsaved.add(el); el.querySelector(".rv-status").innerHTML = `<span class="muted">Not saved yet</span>`; } else unsaved.delete(el);
    updateBar();
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => { timers.delete(el); if (dirty(el) && reviewer()) save(el, {}); }, 2500));
  });
  $("#list").addEventListener("focusout", (e) => {
    const ta = e.target.closest(".rv-comment");
    if (!ta) return;
    const el = ta.closest(".rv-card");
    if (dirty(el) && reviewer()) { clearTimeout(timers.get(el)); save(el, {}); }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") for (const el of unsaved) if (reviewer()) save(el, {});
  });
  window.addEventListener("beforeunload", (e) => { if (unsaved.size) { e.preventDefault(); e.returnValue = ""; } });

  fetch(`/api/review?token=${encodeURIComponent(token)}`, { cache: "no-store" })
    .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "This link isn't available."); return d; })
    .then((d) => {
      data = d;
      document.title = `${d.job.title} · Candidate feedback`;
      $("#jobTitle").textContent = d.job.title;
      $("#jobMeta").textContent = [d.job.company, d.job.location, d.job.arrangement && d.job.arrangement[0].toUpperCase() + d.job.arrangement.slice(1), `${d.candidates.length} candidate${d.candidates.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
      $("#intro").innerHTML = `${esc(d.recruiter || "A recruiter")} shared ${d.candidates.length === 1 ? "this candidate" : "these candidates"} with you. For each one, choose <b>Yes</b> if you'd like to talk to them, <b>Maybe</b> or <b>No</b>, and add a comment if it helps. <b>Everything saves automatically</b> and goes straight to ${esc(d.recruiter || "them")}.`;
      if (d.job.description) $("#jobDesc").textContent = d.job.description; else $("#briefBox").classList.add("hidden");
      $("#list").innerHTML = d.candidates.map(card).join("") || `<p class="muted">No candidates on this list yet.</p>`;
      $("#loading").classList.add("hidden"); $("#page").classList.remove("hidden");
      updateBar();
    })
    .catch((e) => { $("#loading").classList.add("hidden"); $("#error").classList.remove("hidden"); $("#errorText").textContent = e.message; });
})();
