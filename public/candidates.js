// Two tabs on one page:
//   /candidates  People: everyone this account has unlocked (kept forever), with a job filter
//   /jobs        Jobs: each job's candidates by pipeline stage, its brief, market snapshot and feedback
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmtDay = (t) => (t ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
  const fmtMonth = (d) => {
    if (!d) return "";
    if (d === "present") return "Present";
    const [y, m] = String(d).split("-");
    return m ? new Date(+y, +m - 1).toLocaleString(undefined, { month: "short", year: "numeric" }) : y;
  };
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  const verdictOf = (score) => (score >= 80 ? "strong" : score >= 65 ? "good" : score >= 50 ? "possible" : "weak");
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

  const MODE = location.pathname.startsWith("/jobs") ? "jobs" : "candidates";
  let candidates = [];
  let projects = [];
  const projectCache = new Map();
  async function fetchProject(id) {
    if (projectCache.has(id)) return projectCache.get(id);
    const res = await fetch(`/api/me/projects?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) return null;
    const p = await res.json();
    projectCache.set(id, p);
    return p;
  }

  // ---- Header ---------------------------------------------------------------------
  for (const a of document.querySelectorAll(".app-tabs a")) {
    if ((MODE === "jobs" && a.getAttribute("href") === "/jobs") || (MODE === "candidates" && a.getAttribute("href") === "/candidates")) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const HEAD = {
    candidates: ["People", "Everyone you've unlocked, across all your jobs. Saved for good, and free to use again."],
    jobs: ["Jobs", "Every job you're sourcing for, and where each candidate stands."],
  }[MODE];
  $("#pageTitle").textContent = HEAD[0];
  $("#pageSub").textContent = HEAD[1];
  $("#crumb").textContent = "";
  document.title = `${HEAD[0]} · Prospectly`;

  // Pipeline stages. Contacted and Replied are set by the recruiter: Prospectly drafts
  // messages but doesn't send them, so it never assumes either.
  const STAGES = [
    { key: "suggested", label: "Suggested" },
    { key: "shortlisted", label: "Shortlisted" },
    { key: "contacted", label: "Contacted" },
    { key: "replied", label: "Replied" },
    { key: "passed", label: "Passed" },
  ];
  const stageLabel = (k) => STAGES.find((s) => s.key === k)?.label || k;
  const countsOf = (p) => p.stageCounts || { suggested: Math.max(0, (p.candidates || 0) - (p.shortlisted || 0)), shortlisted: p.shortlisted || 0, contacted: 0, replied: 0, passed: 0 };

  function setView(v) {
    $("#vAll").classList.toggle("hidden", v !== "all");
    $("#vProjects").classList.toggle("hidden", v !== "projects");
    $("#vProject").classList.toggle("hidden", v !== "project");
    $(".cx-head").classList.toggle("hidden", v === "project");
  }

  const empty = (title, text) => `
    <div class="cx-empty">
      <h3>${esc(title)}</h3>
      <p class="muted">${esc(text)}</p>
      <a class="btn-primary cx-empty-btn" href="/app?new=1">New job</a>
    </div>`;

  // ---- Candidate rows ---------------------------------------------------------------
  // Previous employers from a full profile (same rule as the server's careerPath).
  function pathOf(p) {
    const seen = new Set([String(p?.company || "").toLowerCase()]), out = [];
    for (const e of p?.experience || []) {
      const k = String(e.company || "").toLowerCase();
      if (!e.company || seen.has(k)) continue;
      seen.add(k); out.push({ c: e.company, d: e.company_domain || null });
      if (out.length === 4) break;
    }
    return out;
  }
  function rowHtml(c, extra = {}) {
    const score = extra.score ?? c.best;
    return `
      <button type="button" class="cx-row" data-id="${esc(c.id)}">
        <span class="cx-avatar" aria-hidden="true">${esc(initials(c.name))}</span>
        <span class="cx-main">
          <span class="cx-name">${esc(c.name)}${extra.added ? `<span class="cx-tag">In project</span>` : ""}${extra.feedback ? window.feedbackChip?.(extra.feedback) || "" : ""}</span>
          <span class="cx-role">${esc(c.title || "—")}${c.company ? ` · <span class="co-name">${window.coLogo?.(c.company, c.company_domain) || ""}<strong>${esc(c.company)}</strong></span>` : ""}</span>
          <span class="cx-meta">${[c.location ? esc(c.location) : "", extra.headline ? esc(extra.headline) : c.projects > 1 ? `In ${c.projects} jobs` : c.lastProject ? `From: ${esc(c.lastProject)}` : ""].filter(Boolean).join(" · ")}</span>
          ${window.careerStrip?.(c.path) || ""}
          ${extra.note ? `<span class="cx-note">${esc(extra.note)}</span>` : ""}
          ${(c.skills || []).length && !extra.headline ? `<span class="cx-skills">${c.skills.slice(0, 4).map((s) => `<span>${esc(s)}</span>`).join("")}</span>` : ""}
        </span>
        ${score != null ? `<span class="cx-score v-${verdictOf(score)}" title="Fit score">${score}</span>` : ""}
      </button>`;
  }

  // ---- All candidates (with job/project filter) -------------------------------------
  let filterProject = null; // { id, ids: Set, shortlisted }
  async function applyJobFilter() {
    const id = $("#jobFilter").value;
    if (!id) { filterProject = null; return renderAll(); }
    $("#allList").innerHTML = `<p class="muted cx-none">Loading…</p>`;
    const p = await fetchProject(id);
    filterProject = p ? { id, ids: new Set((p.items || []).map((s) => s.profile.id)), shortlisted: p.shortlisted || {}, scores: new Map((p.items || []).map((s) => [s.profile.id, s.evaluation])) } : { id, ids: new Set(), shortlisted: {} };
    renderAll();
  }
  $("#jobFilter").addEventListener("change", () => {
    const u = new URL(location.href);
    if ($("#jobFilter").value) u.searchParams.set("job", $("#jobFilter").value); else u.searchParams.delete("job");
    history.replaceState(null, "", u);
    applyJobFilter();
  });

  function renderAll() {
    const q = $("#q").value.trim().toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    let list = candidates.filter((c) => {
      if (filterProject && !filterProject.ids.has(c.id)) return false;
      if (!terms.length) return true;
      const hay = [c.name, c.title, c.company, c.location, c.lastProject, ...(c.skills || [])].join(" ").toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    const scoreOf = (c) => (filterProject ? filterProject.scores.get(c.id)?.fit_score : c.best) ?? 0;
    const sort = $("#sort").value;
    list = list.sort((a, b) =>
      sort === "fit" ? scoreOf(b) - scoreOf(a) : sort === "name" ? String(a.name).localeCompare(String(b.name)) : (b.firstSeenAt || 0) - (a.firstSeenAt || 0));
    const note = $("#filterNote");
    if (filterProject) {
      const added = list.filter((c) => filterProject.shortlisted[c.id]).length;
      const title = projects.find((p) => p.id === filterProject.id)?.title || "this job";
      note.innerHTML = `${list.length} ${list.length === 1 ? "person" : "people"} from <b>${esc(title)}</b>${added ? `, ${added} shortlisted or further` : ""}. <a href="/jobs?project=${encodeURIComponent(filterProject.id)}">Open the job</a>`;
      note.classList.remove("hidden");
    } else note.classList.add("hidden");
    $("#allList").innerHTML = !candidates.length
      ? empty("No one here yet", "Start a job and everyone you unlock is saved here for good, ready to reuse for free.")
      : list.length
        ? list.map((c) => `<div class="pp-item${selected.has(c.id) ? " on" : ""}"><label class="pp-check"><input type="checkbox" data-sel="${esc(c.id)}" ${selected.has(c.id) ? "checked" : ""} aria-label="Select ${esc(c.name)}" /></label>${rowHtml(c, filterProject ? { score: filterProject.scores.get(c.id)?.fit_score, note: filterProject.shortlisted[c.id]?.note } : {})}</div>`).join("")
        : `<p class="muted cx-none">${q ? `No one matches “${esc(q)}”.` : "No one from this job yet."}</p>`;
    shownIds = list.map((c) => c.id);
    paintSelBar();
  }

  // ---- Select people and shortlist them for a job --------------------------------------
  const selected = new Set();
  let shownIds = [];
  function paintSelBar() {
    const bar = $("#selBar");
    if (!bar) return;
    for (const id of [...selected]) if (!candidates.some((c) => c.id === id)) selected.delete(id);
    const n = selected.size;
    bar.classList.toggle("hidden", !n);
    document.body.classList.toggle("has-selbar", !!n);
    if (!n) return;
    const allShown = shownIds.length && shownIds.every((id) => selected.has(id));
    bar.innerHTML = `<span class="pp-count"><b>${n}</b> selected</span>
      ${shownIds.length > 1 && !allShown ? `<button type="button" class="text-btn" data-selall>Select all ${shownIds.length}</button>` : ""}
      <span class="pp-grow"></span>
      <button type="button" class="text-btn" data-selclear>Clear</button>
      <button type="button" class="btn-primary" data-selshort>Shortlist for a job</button>`;
  }
  document.addEventListener("change", (e) => {
    const box = e.target.closest("[data-sel]");
    if (!box) return;
    if (box.checked) selected.add(box.dataset.sel); else selected.delete(box.dataset.sel);
    box.closest(".pp-item")?.classList.toggle("on", box.checked);
    paintSelBar();
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-selall]")) { shownIds.forEach((id) => selected.add(id)); renderAll(); }
    else if (e.target.closest("[data-selclear]")) { selected.clear(); renderAll(); }
    else if (e.target.closest("[data-selshort]")) openJobPicker([...selected]);
  });

  // Pick the job: newest first, with a filter when there are many.
  let picker = null;
  function closePicker() { picker?.remove(); picker = null; document.body.classList.remove("fs-locked"); }
  function openJobPicker(ids) {
    closePicker();
    const names = ids.map((id) => candidates.find((c) => c.id === id)?.name).filter(Boolean);
    const who = ids.length === 1 ? names[0] || "1 person" : `${ids.length} people`;
    const jobs = [...projects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    picker = document.createElement("div");
    picker.className = "fs-wrap";
    picker.innerHTML = `
      <div class="fs-scrim" data-pclose></div>
      <div class="fs-sheet pp-sheet" role="dialog" aria-modal="true" aria-labelledby="ppH">
        <div class="fs-head"><div><h2 id="ppH">Shortlist ${esc(who)}</h2><div class="muted sm">Pick a job. It's free: they're already unlocked.</div></div><button type="button" class="fs-x" data-pclose aria-label="Close">×</button></div>
        <div class="fs-body">
          ${jobs.length > 6 ? `<input type="search" class="pp-q" id="ppQ" placeholder="Find a job" aria-label="Find a job" autocomplete="off" />` : ""}
          <div class="pp-jobs" id="ppJobs" role="radiogroup" aria-label="Jobs">
            ${jobs.length ? jobs.map((p, i) => `<label class="pp-job" data-t="${esc(String(p.title || "").toLowerCase())} ${esc(String(p.location || "").toLowerCase())}"><input type="radio" name="ppJob" value="${esc(p.id)}" ${i === 0 ? "checked" : ""} /><span class="pp-job-t"><b>${esc(p.title || "Untitled job")}</b><span class="muted sm">${[p.company, p.location].filter(Boolean).map(esc).join(" · ")}</span></span></label>`).join("") : `<p class="muted">No jobs yet. <a href="/app?new=1">Start a job</a> first.</p>`}
          </div>
          <p class="muted sm pp-fine">They're added as <b>Shortlisted</b> without a fit score for that job. Run <b>Find more candidates</b> on the job to score them.</p>
          <p class="note err hidden" id="ppErr"></p>
          <div class="al-acts"><button type="button" class="btn-secondary" data-pclose>Cancel</button><button type="button" class="btn-primary" id="ppGo" ${jobs.length ? "" : "disabled"}>Shortlist</button></div>
        </div>
      </div>`;
    document.body.append(picker);
    document.body.classList.add("fs-locked");
    picker.addEventListener("click", (e) => { if (e.target.closest("[data-pclose]")) closePicker(); });
    picker.querySelector("#ppQ")?.addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      picker.querySelectorAll(".pp-job").forEach((l) => l.classList.toggle("hidden", !!q && !l.dataset.t.includes(q)));
    });
    picker.querySelector("#ppGo").addEventListener("click", async (e) => {
      const pid = picker.querySelector("input[name=ppJob]:checked")?.value;
      if (!pid) return;
      const btn = e.target;
      btn.disabled = true; btn.textContent = "Adding…";
      try {
        const res = await fetch("/api/me/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", projectId: pid, candidateIds: ids }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || "Couldn't shortlist them.");
        const job = projects.find((x) => x.id === pid);
        if (job && d.stageCounts) job.stageCounts = d.stageCounts;
        projectCache.delete(pid);
        for (const r of d.results || []) if (r.added) { const c = candidates.find((x) => x.id === r.candidateId); if (c) c.projects = (c.projects || 1) + 1; }
        closePicker();
        selected.clear();
        renderAll();
        const parts = [`${d.shortlisted} shortlisted for ${job?.title || "the job"}`];
        if (d.already) parts.push(`${d.already} already there`);
        toastLink(parts.join(" · "), `/jobs?project=${encodeURIComponent(pid)}`);
      } catch (err) {
        const el = picker?.querySelector("#ppErr");
        if (el) { el.textContent = err.message; el.classList.remove("hidden"); }
        btn.disabled = false; btn.textContent = "Shortlist";
      }
    });
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && picker) closePicker(); });
  // A toast with a link to the job.
  function toastLink(msg, href) {
    toast(msg);
    const el = $("#cxToast");
    if (el) el.insertAdjacentHTML("beforeend", `<a class="text-btn" href="${esc(href)}">Open job</a>`);
  }

  let qTimer;
  $("#q").addEventListener("input", () => { clearTimeout(qTimer); qTimer = setTimeout(renderAll, 120); });
  $("#sort").addEventListener("change", renderAll);

  // ---- Jobs/projects list -------------------------------------------------------------
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  function ago(t) {
    if (!t) return "";
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.round(h / 24);
    return d < 14 ? `${d}d ago` : fmtDay(t);
  }
  const ATS = { greenhouse: ["Greenhouse", "greenhouse.svg"], lever: ["Lever", "lever.png"], smartrecruiters: ["SmartRecruiters", "smartrecruiters.png"], ashby: ["Ashby", "ashby.png"], workable: ["Workable", "workable.png"], recruitee: ["Recruitee", "recruitee.png"] };
  function sourceBadge(src) {
    if (!src) return "";
    if (src.kind === "ats" && ATS[src.ats]) return `<span class="jb-src"><img src="/brand/ats/${ATS[src.ats][1]}" alt="" width="16" height="16" />${esc(ATS[src.ats][0])}</span>`;
    if (src.kind === "linkedin") return `<span class="jb-src"><img src="/brand/linkedin.svg" alt="" width="16" height="16" />LinkedIn</span>`;
    const icon = { link: "🔗", sample: "◇", text: "¶", new: "＋" }[src.kind] || "";
    return `<span class="jb-src"><span class="jb-src-ic" aria-hidden="true">${icon}</span>${esc(src.kind === "link" ? "Job link" : src.label || "New job")}</span>`;
  }
  const HUES = [340, 18, 152, 205, 265, 40, 190, 300];
  const hue = (name) => HUES[[...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
  function faces(p) {
    const f = p.faces || [];
    if (!f.length) return "";
    const more = Math.max(0, (p.candidates || 0) - f.length);
    return `<span class="jb-faces">${f.map((x) => `<span class="jb-face ${x.added ? "added" : ""}" style="--h:${hue(x.name)}" title="${esc(x.name)}${x.added ? " (added)" : ""}">${esc(initials(x.name))}</span>`).join("")}${more ? `<span class="jb-face more">+${more}</span>` : ""}</span>`;
  }

  // A job's pipeline at a glance: one cell per stage (Passed left out).
  const pipeHtml = (counts) => `<div class="jb-pipe">${STAGES.filter((s) => s.key !== "passed").map((s) =>
    `<span class="jb-st st-${s.key}${counts[s.key] ? "" : " zero"}"><b>${counts[s.key] || 0}</b>${s.label}</span>`).join("")}</div>`;

  function renderProjects() {
    const head = projects.length ? `
      <div class="jb-strip">
        <span class="muted">${plural(projects.length, "job")}${projects.some((p) => p.newFeedback) ? ` · <b class="jb-new-count">${projects.reduce((n, p) => n + (p.newFeedback || 0), 0)} new feedback</b>` : ""}</span>
        <a class="btn-primary jb-new" href="/app?new=1">+ New job</a>
      </div>` : "";
    $("#projectList").innerHTML = projects.length
      ? head + `<div class="jb-grid">${projects.map((p) => {
          const arr = p.arrangement ? `<span class="jb-pill a-${esc(p.arrangement)}">${esc(cap(p.arrangement))}</span>` : "";
          return `
        <article class="jb-card" data-id="${esc(p.id)}" tabindex="0" role="button" aria-label="Open ${esc(p.title)}">
          <div class="jb-info">
            <div class="jb-top">${sourceBadge(p.source)}${arr}</div>
            <h3 class="jb-title">${esc(p.title)}</h3>
            ${p.company ? `<div class="jb-co">${window.coLogo?.(p.company, p.company_domain, "md") || ""}<span>${esc(p.company)}</span></div>` : ""}
            ${p.location ? `<div class="jb-loc" title="${esc(p.location)}">${esc(p.location)}</div>` : ""}
            ${p.newFeedback ? `<div class="jb-new-fb">${plural(p.newFeedback, "new feedback", "new feedback")} from your team</div>` : ""}
          </div>
          ${pipeHtml(countsOf(p))}
          <div class="jb-foot">
            <span class="muted">Updated ${esc(ago(p.updatedAt || p.createdAt))}</span>
            <span class="jb-actions">
              <a class="jb-again" href="/app?project=${encodeURIComponent(p.id)}" title="Search again and add new people to this job">Find more</a>
              <span class="jb-open" aria-hidden="true">Open ›</span>
            </span>
          </div>
        </article>`;
        }).join("")}</div>`
      : empty("No jobs yet", "Start a job from your careers site, a job link or a blank brief. Its candidates, brief and market snapshot all live here.");
  }
  $("#projectList").addEventListener("click", (e) => {
    if (e.target.closest(".jb-again, .jb-new")) return; // links
    const b = e.target.closest(".jb-card");
    if (b) openProject(b.dataset.id);
  });
  $("#projectList").addEventListener("keydown", (e) => {
    const b = e.target.closest(".jb-card");
    if (b && (e.key === "Enter" || e.key === " ") && !e.target.closest("a")) { e.preventDefault(); openProject(b.dataset.id); }
  });
  $("#backToProjects").addEventListener("click", () => {
    history.replaceState(null, "", "/jobs");
    if (MODE !== "jobs") location.href = "/jobs"; else setView("projects");
  });

  // ---- One job/project -----------------------------------------------------------------
  let currentProject = null;
  let stageTab = "suggested";
  let jobTab = "candidates";

  const stageIn = (p, id) => p.stages?.[id] || (p.shortlisted?.[id] ? "shortlisted" : "suggested");
  const stageCountsOf = (p) => {
    const c = Object.fromEntries(STAGES.map((s) => [s.key, 0]));
    for (const s of p.items || []) c[stageIn(p, s.profile.id)]++;
    return c;
  };
  // The next step for someone at each stage, right on their row. Moving anywhere else is in
  // their panel.
  const ACTIONS = {
    suggested: [["passed", "Pass", ""], ["shortlisted", "Shortlist", "ink"]],
    shortlisted: [["reach", "Reach out", ""], ["contacted", "Mark contacted", "ink"]],
    contacted: [["replied", "Mark replied", "ink"]],
    replied: [],
    passed: [["suggested", "Restore", ""]],
  };
  const EMPTY = {
    suggested: ["No one left to review", "Everyone from this job's searches has been shortlisted or passed. Find more candidates to keep going."],
    shortlisted: ["No one shortlisted yet", "Shortlist the people worth reaching out to from Suggested."],
    contacted: ["No one marked as contacted", "After you send someone a message, mark them as contacted to keep track. Prospectly drafts messages but doesn't send them."],
    replied: ["No replies marked yet", "When someone writes back, mark them as replied."],
    passed: ["No one passed", "People you pass on are kept here, out of the way, in case you change your mind."],
  };

  function renderProjectList() {
    const p = currentProject;
    if (!p) return;
    const counts = stageCountsOf(p);
    $("#projectSeg").innerHTML = STAGES.map((s) => `<button type="button" role="tab" data-v="${s.key}" class="${s.key === stageTab ? "on" : ""}${s.key === "passed" ? " st-passed" : ""}" aria-selected="${s.key === stageTab}">${s.label} <span class="cx-count">${counts[s.key] || ""}</span></button>`).join("");
    const list = (p.items || []).filter((s) => stageIn(p, s.profile.id) === stageTab);
    const row = (s) => {
      const id = s.profile.id;
      const acts = ACTIONS[stageTab].map(([to, label, kind]) => `<button type="button" class="${kind === "ink" ? "btn-primary" : "btn-secondary"} cx-act" data-move="${to}" data-id="${esc(id)}">${label}</button>`).join("");
      return `<div class="cx-row-wrap">${rowHtml(
        { id, name: s.profile.name, title: s.profile.title, company: s.profile.company, company_domain: s.profile.company_domain, location: s.profile.location, path: pathOf(s.profile) },
        { score: s.evaluation.fit_score, headline: s.evaluation.headline, note: p.notes?.[id] || p.shortlisted?.[id]?.note, feedback: p.feedback?.[id] },
      )}${acts ? `<div class="cx-acts">${acts}</div>` : ""}</div>`;
    };
    const [et, ed] = EMPTY[stageTab];
    $("#projectList2").innerHTML = list.length ? list.map(row).join("")
      : `<div class="cx-empty"><h3>${esc(et)}</h3><p class="muted">${esc(ed)}</p>${stageTab === "suggested" ? `<a class="btn-primary cx-empty-btn" href="/app?project=${encodeURIComponent(p.id)}">Find more candidates</a>` : ""}</div>`;
    const fb = $("#jobTabs [data-v=feedback] .cx-count");
    if (fb) fb.textContent = Object.values(p.feedback || {}).filter((f) => f?.comments?.length || f?.yes || f?.maybe || f?.no).length || "";
  }
  $("#projectSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b) { stageTab = b.dataset.v; renderProjectList(); }
  });

  // Move someone to a stage (or open Reach out). Optimistic: the list updates at once.
  async function moveTo(id, stage, note) {
    const p = currentProject;
    if (!p) return;
    const before = stageIn(p, id);
    p.stages = { ...(p.stages || {}), [id]: stage };
    renderProjectList();
    if (drawerCandidate?.id === id) renderStagePicker();
    try {
      const res = await fetch("/api/me/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: p.id, candidateId: id, stage, ...(note !== undefined ? { note } : {}) }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Couldn't update.");
      if (["shortlisted", "contacted", "replied"].includes(stage)) p.shortlisted = { ...(p.shortlisted || {}), [id]: p.shortlisted?.[id] || { addedAt: Date.now() } };
      else if (p.shortlisted) delete p.shortlisted[id];
      const sum = projects.find((x) => x.id === p.id);
      if (sum && d.stageCounts) { sum.stageCounts = d.stageCounts; sum.shortlisted = d.count; }
      toast(`${nameOf(id)} moved to ${stageLabel(stage)}.`, () => moveTo(id, before));
    } catch (err) {
      p.stages[id] = before;
      renderProjectList();
      toast(err.message);
    }
  }
  const nameOf = (id) => (currentProject?.items || []).find((s) => s.profile.id === id)?.profile.name || "Candidate";
  $("#projectList2").addEventListener("click", (e) => {
    const b = e.target.closest("[data-move]");
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.move === "reach") return reachOutFor(b.dataset.id);
    moveTo(b.dataset.id, b.dataset.move);
  });
  function reachOutFor(id) {
    const s = (currentProject?.items || []).find((x) => x.profile.id === id);
    if (!s) return;
    window.openReachOut?.({ candidateId: id, projectId: currentProject.id, name: s.profile.name, title: s.profile.title, company: s.profile.company, linkedin: s.contact?.linkedin, contact: s.contact });
  }
  // Reach out asks "Sent it? Mark as contacted" after a draft is copied or opened.
  document.addEventListener("outreach-sent", (e) => {
    const { candidateId, projectId } = e.detail || {};
    if (currentProject && projectId === currentProject.id && candidateId) moveTo(candidateId, "contacted");
  });

  // A short message at the bottom of the screen, with Undo when there's something to undo.
  let toastTimer;
  function toast(msg, undo) {
    let el = $("#cxToast");
    if (!el) { el = document.createElement("div"); el.id = "cxToast"; el.className = "cx-toast"; el.setAttribute("role", "status"); document.body.append(el); }
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button type="button" class="text-btn">Undo</button>` : ""}`;
    el.classList.add("on");
    if (undo) el.querySelector("button").onclick = () => { el.classList.remove("on"); undo(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("on"), 5000);
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-share]");
    if (b) window.openShareFeedback?.(b.dataset.share, currentProject?.title);
    const al = e.target.closest("[data-alert]");
    if (al) window.openJobAlert?.(al.dataset.alert, currentProject?.title, (a) => {
      paintAlert(a);
      toast(a.enabled ? `Weekly alert on: up to ${a.maxNew} new people (${a.maxNew} credits) a week` : "Weekly alert off");
    });
  });
  // The header button says whether this job's weekly alert is on.
  function paintAlert(a) {
    const b = $("#alertBtn");
    if (!b || !a) return;
    b.classList.toggle("on", !!a.enabled);
    b.querySelector(".alert-lbl").textContent = a.enabled ? `Weekly alert: on` : "Weekly alert";
    b.title = a.enabled ? `Up to ${a.maxNew} new people a week (${a.maxNew} credits max)` : "Get new matches for this job every week";
  }

  // Job details: the brief the search ran on, and where it came from.
  function detailsHtml(p) {
    const j = p.job || {};
    const url = /^https?:\/\//i.test(j.sourceUrl || "") ? j.sourceUrl : null;
    let host = "";
    try { host = url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch {}
    const src = j.sourceKind || (j.source && !/^\w+:[^:]+:/.test(j.source) ? j.source : "") || "";
    const row = (label, value) => (value ? `<div class="jd-row"><dt>${esc(label)}</dt><dd>${value}</dd></div>` : "");
    const list = (v) => (v ? `<span class="jd-chips">${String(v).split(/,\s*/).filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("")}</span>` : "");
    const where = j.arrangement === "remote" ? "Remote" : [j.location, j.arrangement && cap(j.arrangement), j.arrangement !== "remote" && j.radius ? `within ${j.radius} mi` : ""].filter(Boolean).join(" · ");
    return `
      ${src || url ? `<div class="jd-source">
        <span class="jd-source-label">Source</span>
        <span>${esc(src || "Job link")}${url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">View original posting${host ? ` on ${esc(host)}` : ""} ↗</a>` : ""}</span>
      </div>` : ""}
      <dl class="jd">
        ${row("Title", esc(j.title || p.title))}
        ${row("Location", esc(where))}
        ${row("Experience", esc(j.experience))}
        ${row("Compensation", esc(j.compensation))}
        ${row("Company", esc(j.company))}
        ${row("Must-haves", list(j.mustHaves))}
        ${row("Nice-to-haves", list(j.niceToHaves))}
        ${row("Exclude", esc(j.exclusions))}
      </dl>
      ${j.description ? `<h4 class="jd-h">What the job is</h4><div class="jd-desc">${esc(j.description).replace(/\n/g, "<br>")}</div>` : ""}
      <p class="muted sm jd-foot">This is the brief the search ran on. ${p.searches > 1 ? `This job has been searched ${p.searches} times; this is the latest brief.` : ""}</p>
      <a class="btn-secondary jd-edit" href="/app?project=${encodeURIComponent(p.id)}">Edit the brief and find more</a>`;
  }

  function showJobTab(tab) {
    jobTab = tab;
    for (const b of document.querySelectorAll("#jobTabs button")) b.classList.toggle("on", b.dataset.v === tab);
    $("#jtCandidates").classList.toggle("hidden", tab !== "candidates");
    $("#jtDetails").classList.toggle("hidden", tab !== "details");
    $("#jtInsights").classList.toggle("hidden", tab !== "insights");
    $("#jtFeedback").classList.toggle("hidden", tab !== "feedback");
    const p = currentProject;
    if (!p) return;
    if (tab === "feedback") $("#jtFeedback").innerHTML = feedbackHtml(p);
    if (tab === "details") $("#jtDetails").innerHTML = `<div class="cx-panel">${detailsHtml(p)}</div>`;
    if (tab === "insights") {
      const box = $("#jtInsights");
      if (!p.insights) {
        box.innerHTML = `<div class="cx-empty"><h3>No market snapshot</h3><p class="muted">Market insights are saved with each search. Run a new search for this job to capture one.</p></div>`;
      } else {
        box.innerHTML = `<p class="muted sm jd-snap">Snapshot from the search on ${esc(fmtDay(p.insightsAt || p.updatedAt))}. Figures aren't updated live.</p><div id="insBox" class="insights"></div>`;
        window.renderInsights?.($("#insBox"), p.insights);
      }
    }
    const u = new URL(location.href);
    u.searchParams.set("tab", tab);
    history.replaceState(null, "", u);
  }
  $("#jobTabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b) showJobTab(b.dataset.v);
  });

  // Everything the team said on this job's shared link, by candidate.
  function feedbackHtml(p) {
    const byId = new Map((p.items || []).map((s) => [s.profile.id, s]));
    const list = Object.entries(p.feedback || {}).filter(([, f]) => f?.comments?.length).map(([id, f]) => ({ id, f, s: byId.get(id) }))
      .filter((x) => x.s).sort((a, b) => (b.f.comments[0]?.at || 0) - (a.f.comments[0]?.at || 0));
    if (!list.length) return `<div class="cx-empty"><h3>No feedback yet</h3><p class="muted">Share this job with a hiring manager or teammate. They vote Yes, Maybe or No on each candidate, no account needed, and it shows up here.</p><button type="button" class="btn-primary" data-share="${esc(p.id)}">Share for feedback</button></div>`;
    return `<div class="cx-fb-list">${list.map(({ id, f, s }) => `
      <div class="cx-fb-item">
        <button type="button" class="cx-fb-who cx-row-link" data-id="${esc(id)}"><b>${esc(s.profile.name)}</b><span class="muted sm">${esc(s.profile.title || "")} · ${esc(stageLabel(stageIn(p, id)))}</span></button>
        ${window.feedbackBlock(f)}
      </div>`).join("")}</div>`;
  }

  async function openProject(id, tab) {
    if (MODE !== "jobs") { location.href = `/jobs?project=${encodeURIComponent(id)}`; return; }
    setView("project");
    history.replaceState(null, "", `/jobs?project=${encodeURIComponent(id)}`);
    $("#projectHead").innerHTML = `<div class="muted">Loading…</div>`;
    $("#projectList2").innerHTML = "";
    const p = await fetchProject(id);
    if (!p) { $("#projectHead").innerHTML = `<p class="note err">Couldn't open that job.</p>`; return; }
    currentProject = p;
    if (p.stages) for (const k of Object.keys(p.stages)) if (typeof p.stages[k] !== "string") p.stages[k] = p.stages[k]?.stage || "suggested";
    // Start where the work is: people to review, else the shortlist.
    const c0 = stageCountsOf(p);
    stageTab = c0.suggested ? "suggested" : c0.shortlisted ? "shortlisted" : c0.contacted ? "contacted" : "suggested";
    const j = p.job || {};
    const sum = projects.find((x) => x.id === p.id) || p;
    $("#projectHead").innerHTML = `
      <div class="cx-ph">
        ${sum.company ? `<span class="cx-ph-logo">${window.coLogo?.(sum.company, sum.company_domain, "md src") || ""}</span>` : ""}
        <div class="cx-ph-t">
          <h2>${esc(p.title)}</h2>
          <div class="muted">${[sum.company, p.location, p.arrangement && cap(p.arrangement), `updated ${fmtDay(p.updatedAt)}`].filter(Boolean).map(esc).join(" · ")}${j.sourceUrl ? ` · <a class="cx-source-link" href="${esc(j.sourceUrl)}" target="_blank" rel="noopener">Original posting ↗</a>` : ""}</div>
        </div>
      </div>
      <div class="cx-head-actions">
        <a class="btn-primary jb-again-btn" href="/app?project=${encodeURIComponent(p.id)}">Find more candidates</a>
        <button type="button" class="btn-secondary share-btn" data-share="${esc(p.id)}">Share for feedback</button>
        <button type="button" class="btn-secondary alert-btn" data-alert="${esc(p.id)}" id="alertBtn"><span class="dot" aria-hidden="true"></span><span class="alert-lbl">Weekly alert</span></button>
      </div>`;
    window.fetchJobAlert?.(p.id).then(paintAlert);
    renderProjectList();
    showJobTab(["candidates", "details", "insights", "feedback"].includes(tab) ? tab : "candidates");
  }

  // ---- A search running for this job ---------------------------------------------------
  // New job and "Find more" both land here: the search's progress, then its candidates.
  const RUN_STEPS = [["plan", "Plan"], ["search", "Search"], ["rank", "Screen"], ["done", "Shortlist"]];
  function runCardHtml({ title, msg, step, state = "running", link }) {
    const idx = RUN_STEPS.findIndex(([k]) => k === step);
    return `
      <div class="run-card-main">
        ${state === "running" ? `<span class="run-spin" aria-hidden="true"></span>` : `<span class="run-ic ${state}" aria-hidden="true">${state === "error" ? "!" : "✓"}</span>`}
        <div class="run-card-t">
          <b>${esc(title)}</b>
          <span class="muted sm">${esc(msg || "")}</span>
          ${state === "running" ? `<ol class="run-steps">${RUN_STEPS.map(([k, l], i) => `<li class="${i < idx ? "done" : i === idx ? "on" : ""}">${l}</li>`).join("")}</ol>` : ""}
        </div>
        ${link || ""}
      </div>`;
  }
  async function watchRun(runId, pid) {
    setView("project");
    $("#vProject").classList.add("is-running");
    const card = $("#runCard");
    card.classList.remove("hidden");
    card.innerHTML = runCardHtml({ title: "Starting your search…", msg: "This usually takes a minute or two. You can leave this page; results are saved to the job.", step: "plan" });
    // The job may already exist (Find more); show it while the search runs.
    const existing = await fetchProject(pid);
    if (existing) await openProject(pid);
    else $("#projectHead").innerHTML = `<div class="cx-ph"><div class="cx-ph-t"><h2>New job</h2><div class="muted">Finding candidates…</div></div></div>`;
    $("#vProject").classList.toggle("is-new", !existing);
    const started = Date.now();
    let title = existing?.title || "";
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const res = await fetch(`/api/source/status?id=${encodeURIComponent(runId)}`, { cache: "no-store" }).catch(() => null);
      if (!res || res.status === 404) {
        if (Date.now() - started > 60_000) return runFailed(pid, "The search never started. Please try again.");
        continue;
      }
      if (!res.ok) continue;
      const run = await res.json();
      if (!title && run.job?.title) {
        title = run.job.title;
        $("#projectHead").innerHTML = `<div class="cx-ph"><div class="cx-ph-t"><h2>${esc(title)}</h2><div class="muted">${esc([run.job.location, run.job.arrangement && cap(run.job.arrangement)].filter(Boolean).join(" · "))}</div></div></div>`;
        document.title = `${title} · Prospectly`;
      }
      const evs = run.events || [];
      const err = evs.find((e) => e.type === "error");
      if (err) return runFailed(pid, err.message);
      const result = evs.find((e) => e.type === "result");
      if (result) return runDone(pid, result);
      const last = [...evs].reverse().find((e) => e.type === "status");
      card.innerHTML = runCardHtml({ title: title ? `Finding candidates for ${title}` : "Finding candidates…", msg: last?.message || "Reading your brief…", step: last?.step || "plan" });
      if (run.status !== "running" || Date.now() - (run.updatedAt || started) > 5 * 60_000) return runFailed(pid, "The search stopped responding. Please try again.");
    }
  }
  async function runDone(pid, result) {
    const n = result.shortlist?.length || 0;
    const card = $("#runCard");
    $("#vProject").classList.remove("is-running", "is-new");
    if (result.account?.balance != null) document.dispatchEvent(new CustomEvent("credits-changed", { detail: { balance: result.account.balance } }));
    if (!n) {
      card.innerHTML = runCardHtml({ title: "No candidates found", msg: "Try a broader title, a bigger radius, or fewer must-haves.", state: "error", link: `<a class="btn-secondary" href="/app${projectCache.has(pid) || (await fetchProject(pid)) ? `?project=${encodeURIComponent(pid)}` : ""}">Edit the brief</a>` });
      return;
    }
    card.classList.add("hidden");
    projectCache.delete(pid);
    const ps = await fetch("/api/me/projects", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (ps?.projects) { projects = ps.projects; renderProjects(); }
    await openProject(pid, "candidates");
    stageTab = "suggested";
    renderProjectList();
    const charged = result.account?.charged || 0;
    toast(`${n} candidate${n === 1 ? "" : "s"} found${charged ? ` · ${charged} credit${charged === 1 ? "" : "s"} used` : " · no credits used"}.`);
  }
  async function runFailed(pid, msg) {
    $("#vProject").classList.remove("is-running");
    const has = await fetchProject(pid);
    $("#runCard").innerHTML = runCardHtml({ title: "The search didn't finish", msg, state: "error", link: `<a class="btn-secondary" href="/app${has ? `?project=${encodeURIComponent(pid)}` : ""}">Edit the brief</a>` });
  }

  // ---- Candidate drawer -----------------------------------------------------------
  async function openCandidate(id) {
    $("#drawerBody").innerHTML = `<div class="muted" style="padding:30px 4px">Loading…</div>`;
    $("#drawer").classList.remove("hidden");
    $("#scrim").classList.remove("hidden");
    document.body.classList.add("cx-locked");
    const res = await fetch(`/api/me/candidates?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) { $("#drawerBody").innerHTML = `<p class="note err">Couldn't load this candidate.</p>`; return; }
    const c = await res.json();
    drawerCandidate = c;
    const p = c.profile || {};
    const ct = c.contact || { emails: [], phones: [] };
    const links = [
      ct.linkedin && `<a href="${esc(ct.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>`,
      ct.github && `<a href="${esc(ct.github)}" target="_blank" rel="noopener">GitHub</a>`,
    ].filter(Boolean).join("");
    const contact = [...(ct.emails || []).map((m) => `<a href="mailto:${esc(m)}">${esc(m)}</a>`), ...(ct.phones || []).map(esc)];
    $("#drawerBody").innerHTML = `
      <div class="cx-d-head">
        <span class="cx-avatar lg" aria-hidden="true">${esc(initials(p.name))}</span>
        <div>
          <h2 id="dName">${esc(p.name)}</h2>
          ${p.license ? `<div class="cx-lic">${window.licenseBadge(p.license)}</div>` : ""}
          <div class="cx-role">${esc(p.title || "—")}${p.company ? ` · <span class="co-name">${window.coLogo?.(p.company, p.company_domain) || ""}${window.orgLink ? window.orgLink(p.company, p.company_linkedin, p.company_domain, true) : `<strong>${esc(p.company)}</strong>`}</span>` : ""}</div>
          <div class="cx-meta">${[p.location, p.years_experience != null ? `${p.years_estimated ? "~" : ""}${p.years_experience} yrs experience` : "", `Added ${fmtDay(c.firstSeenAt)}`].filter(Boolean).map(esc).join(" · ")}</div>
        </div>
      </div>
      <div class="cx-links"><button type="button" class="btn-primary cx-reach" id="drawerReach">Reach out</button>${links}</div>
      <div id="stagePick"></div>
      <h5>Fit by job</h5>
      <div class="cx-d-projects">${(() => {
        // One card per job they were scored for: the job being viewed first, each a tap away
        // from its full score breakdown.
        const here = currentProject?.id;
        const list = (c.projects || []).slice().reverse();
        list.sort((a, b) => ((b.projectId || b.runId) === here) - ((a.projectId || a.runId) === here));
        return list.map((x) => {
          const pid = x.projectId || x.runId, cur = pid === here;
          return `<div class="cx-d-proj${cur ? " cur" : ""}">
            ${x.fit_score == null
              ? `<span class="cx-score v-weak" title="Not scored for this job yet">—</span>`
              : `<button type="button" class="cx-score v-${esc(x.verdict || verdictOf(x.fit_score))}" data-fs-project="${esc(pid)}" aria-label="Fit score ${x.fit_score} for ${esc(x.title)}. See how it was scored">${x.fit_score}</button>`}
            <div class="cx-d-proj-t">
              <b>${esc(x.title)}${x.stage && x.stage !== "suggested" ? ` <span class="cx-tag st-${esc(x.stage)}">${esc(stageLabel(x.stage))}</span>` : x.shortlisted ? ` <span class="cx-tag">Shortlisted</span>` : ""}</b>
              ${x.headline ? `<span class="cx-d-hl">${esc(x.headline)}</span>` : ""}
              <span class="muted sm">Scored ${fmtDay(x.at)}</span>
              ${x.note ? `<span class="cx-note">${esc(x.note)}</span>` : ""}
              <span class="cx-d-acts">
                ${x.fit_score == null ? `<span class="muted sm">Not scored for this job yet</span>` : `<button type="button" class="text-btn" data-fs-project="${esc(pid)}">How it was scored ›</button>`}
                ${cur ? "" : `<button type="button" class="text-btn cx-d-proj-main" data-project="${esc(pid)}">Open job ›</button>`}
              </span>
            </div>
          </div>`;
        }).join("");
      })()}</div>
      ${addToJobHtml(c)}
      ${currentProject?.feedback?.[c.id]?.comments?.length ? `<h5>Feedback on ${esc(currentProject.title)}</h5>${window.feedbackBlock(currentProject.feedback[c.id])}` : ""}
      ${c.github?.found ? `<h5>GitHub activity</h5>${window.ghBlock(c.github)}` : ""}
      ${p.license ? `<h5>License</h5>${window.licenseBlock(p.license)}` : ""}
      ${p.summary && !String(p.id || c.id).match(/^(npi|txrn)-/) ? `<h5>Summary</h5><p>${esc(p.summary)}</p>` : ""}
      <h5>Experience</h5>
      ${(p.experience || []).length ? `<ul class="timeline logos">${p.experience.map((x) => `
        <li>${window.coLogo?.(x.company || "?", x.company_domain, "md") || ""}<div><div><strong>${esc(x.title || "—")}</strong>${x.company ? ` · ${window.orgLink ? window.orgLink(x.company, x.company_linkedin, x.company_domain) : esc(x.company)}` : ""}</div>
        <div class="when">${x.location ? `${esc(x.location)} · ` : ""}${fmtMonth(x.start)}${x.start || x.end ? " – " : ""}${fmtMonth(x.end)}</div>
        ${x.summary ? `<div class="sum">${esc(x.summary)}</div>` : ""}</div></li>`).join("")}</ul>` : `<p class="muted">Not listed</p>`}
      <h5>Education</h5>
      ${(p.education || []).length ? p.education.map((x) => `<div class="edu-row">${window.coLogo?.(x.school, x.school_domain) || ""}<span>${x.school && window.orgLink ? window.orgLink(x.school, x.school_linkedin, x.school_domain) : esc(x.school || "—")}${(x.degrees || []).length || (x.majors || []).length ? ` · ${esc([...(x.degrees || []), ...(x.majors || [])].join(", "))}` : ""}</span></div>`).join("") : `<p class="muted">Not listed</p>`}
      <h5>Skills</h5>
      <div class="cx-skills wrap">${(p.skills || []).map((s) => `<span>${esc(s)}</span>`).join("") || `<span class="muted">Not listed</span>`}</div>
      <h5>Contact</h5>
      <div>${contact.length ? contact.join(" · ") : `<span class="muted">Use Reach out to unlock their personal email or mobile</span>`}</div>`;
    renderStagePicker();
  }
  let drawerCandidate = null;
  // Add someone already unlocked to another job: free, as Shortlisted.
  function addToJobHtml(c) {
    const inJobs = new Set((c.projects || []).map((x) => x.projectId || x.runId));
    const options = projects.filter((p) => !inJobs.has(p.id));
    if (!options.length) return "";
    return `<div class="cx-addjob">
      <label for="addJobSel">Shortlist for another job</label>
      <div class="cx-addjob-row">
        <select id="addJobSel">${options.map((p) => `<option value="${esc(p.id)}">${esc(p.title)}${p.location ? ` · ${esc(p.location)}` : ""}</option>`).join("")}</select>
        <button type="button" class="btn-secondary" id="addJobBtn">Shortlist</button>
      </div>
      <p class="muted sm">Free, since they're already unlocked. They're added as Shortlisted.</p>
    </div>`;
  }
  document.addEventListener("click", async (e) => {
    if (e.target.id !== "addJobBtn" || !drawerCandidate) return;
    const pid = $("#addJobSel").value, id = drawerCandidate.id, btn = e.target;
    btn.disabled = true;
    try {
      const res = await fetch("/api/me/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", projectId: pid, candidateId: id }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Couldn't add them.");
      projectCache.delete(pid);
      const sum = projects.find((x) => x.id === pid);
      if (sum && d.stageCounts) sum.stageCounts = d.stageCounts;
      toast(`Added to ${sum?.title || "the job"} as Shortlisted.`);
      openCandidate(id);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });
  // Stage and note for the job being viewed, at the top of the panel.
  function renderStagePicker() {
    const box = $("#stagePick");
    const p = currentProject, c = drawerCandidate;
    if (!box) return;
    if (!p || !c || !(p.items || []).some((s) => s.profile.id === c.id)) { box.innerHTML = ""; return; }
    const cur = stageIn(p, c.id);
    const note = p.notes?.[c.id] ?? p.shortlisted?.[c.id]?.note ?? "";
    box.innerHTML = `
      <div class="cx-stagebox">
        <div class="cx-stagebox-h"><span>Stage for <b>${esc(p.title)}</b></span></div>
        <div class="cx-stage-row" role="radiogroup" aria-label="Stage">${STAGES.map((s) => `<button type="button" role="radio" aria-checked="${s.key === cur}" class="cx-stage-opt${s.key === cur ? " on" : ""}" data-stage-to="${s.key}">${s.label}</button>`).join("")}</div>
        <p class="muted sm cx-stage-hint">You set Contacted and Replied. Prospectly drafts messages but doesn't send them.</p>
        <label class="cx-note-label" for="stageNote">Note</label>
        <textarea id="stageNote" rows="2" maxlength="1000" placeholder="Add a note for later, e.g. strong ICU background">${esc(note)}</textarea>
        <span class="muted sm" id="stageNoteStatus" aria-live="polite"></span>
      </div>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-stage-to]");
    if (b && drawerCandidate) moveTo(drawerCandidate.id, b.dataset.stageTo);
  });
  let noteTimer;
  document.addEventListener("input", (e) => {
    if (e.target.id !== "stageNote" || !currentProject || !drawerCandidate) return;
    clearTimeout(noteTimer);
    $("#stageNoteStatus").textContent = "";
    const id = drawerCandidate.id, text = e.target.value;
    noteTimer = setTimeout(async () => {
      const res = await fetch("/api/me/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: currentProject.id, candidateId: id, add: stageIn(currentProject, id) !== "suggested" && stageIn(currentProject, id) !== "passed", note: text, stage: stageIn(currentProject, id) }) }).catch(() => null);
      if (res?.ok) { currentProject.notes = { ...(currentProject.notes || {}), [id]: text }; renderProjectList(); $("#stageNoteStatus").textContent = "Saved"; }
      else $("#stageNoteStatus").textContent = "Couldn't save. Check your connection.";
    }, 700);
  });
  // The full fit-score breakdown for the open candidate on one job/project.
  async function openScore(pid) {
    const c = drawerCandidate;
    if (!c) return;
    const p = await fetchProject(pid);
    const item = p && (p.items || []).find((x) => x.profile?.id === c.id);
    const meta = (c.projects || []).find((x) => (x.projectId || x.runId) === pid) || {};
    window.openFitScore?.({
      name: c.profile?.name, job: p?.title || meta.title,
      evaluation: item?.evaluation || { fit_score: meta.fit_score, verdict: meta.verdict, headline: meta.headline },
      foundBy: item?.profile?.found_by,
    });
  }
  function closeDrawer() {
    $("#drawer").classList.add("hidden");
    $("#scrim").classList.add("hidden");
    document.body.classList.remove("cx-locked");
  }
  document.addEventListener("click", (e) => {
    const row = e.target.closest(".cx-row, .cx-row-link");
    if (row) return openCandidate(row.dataset.id);
    const fs = e.target.closest("[data-fs-project]");
    if (fs) return openScore(fs.dataset.fsProject);
    const pj = e.target.closest(".cx-d-proj-main");
    if (pj) { closeDrawer(); openProject(pj.dataset.project); }
  });
  $("#closeDrawer").addEventListener("click", closeDrawer);
  document.addEventListener("click", (e) => {
    if (e.target.id !== "drawerReach" || !drawerCandidate) return;
    const c = drawerCandidate, p = c.profile || {}, last = (c.projects || [])[c.projects.length - 1] || {};
    window.openReachOut?.({ candidateId: c.id, projectId: currentProject?.id || last.projectId || last.runId, name: p.name, title: p.title, company: p.company, linkedin: c.contact?.linkedin, contact: c.contact });
  });
  document.addEventListener("credits-changed", (e) => {
    const pill = $("#creditsPill");
    pill.textContent = `${e.detail.balance.toLocaleString()} credit${e.detail.balance === 1 ? "" : "s"}`;
    const sc = document.getElementById("shellCredits");
    if (sc) sc.textContent = e.detail.balance.toLocaleString();
  });
  $("#scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

  // ---- Load ---------------------------------------------------------------------
  (async () => {
    const user = await window.prospectlyAuth.requireUser();
    window.__USER = user;
    if (user && $("#menuWho")) {
      $("#menuWho").innerHTML = `<strong>${esc(user.profile?.full_name || user.email || "")}</strong>${esc(user.profile?.company || user.email || "")}`;
      $("#menuWho").classList.remove("hidden");
      $("#signOut").classList.remove("hidden");
    }
    const get = (u) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [cs, ps, acct] = await Promise.all([get("/api/me/candidates"), get("/api/me/projects"), get("/api/me/account")]);
    candidates = cs?.candidates || [];
    projects = ps?.projects || [];
    if (acct) {
      const pill = $("#creditsPill");
      pill.textContent = `${acct.balance.toLocaleString()} credit${acct.balance === 1 ? "" : "s"}`;
      pill.classList.toggle("low", acct.balance < 5);
      pill.classList.remove("hidden");
    }
    const params = new URLSearchParams(location.search);
    // Old links (/candidates?project= or ?view=projects) now live under Jobs.
    if (MODE === "candidates" && (params.get("project") || params.get("view") === "projects")) {
      location.replace(params.get("project") ? `/jobs?project=${encodeURIComponent(params.get("project"))}` : "/jobs");
      return;
    }
    if (MODE === "jobs") {
      renderProjects();
      const runId = params.get("run");
      if (params.get("project") && runId) watchRun(runId, params.get("project"));
      else if (params.get("project")) openProject(params.get("project"), params.get("tab"));
      else setView("projects");
      return;
    }
    $("#jobFilter").innerHTML = `<option value="">All jobs</option>${projects.map((p) => `<option value="${esc(p.id)}">${esc(p.title)}${p.location ? ` · ${esc(p.location)}` : ""}</option>`).join("")}`;
    $("#jobFilter").disabled = !projects.length;
    setView("all");
    if (params.get("job") && projects.some((p) => p.id === params.get("job"))) {
      $("#jobFilter").value = params.get("job");
      await applyJobFilter();
    } else renderAll();
  })();
})();
