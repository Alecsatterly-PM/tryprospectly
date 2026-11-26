// Candidates: every candidate this account has unlocked (kept forever), and the sourcing
// projects (searches) they came from.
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

  let candidates = [];
  let projects = [];

  // ---- Header: account, credits, menu --------------------------------------------
  $("#menuBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("#menuPop").classList.toggle("hidden") === false;
    $("#menuBtn").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".menu-wrap")) $("#menuPop").classList.add("hidden"); });
  $("#signOut").addEventListener("click", () => window.prospectlyAuth.signOut());

  // ---- Views --------------------------------------------------------------------
  function setView(v, push = true) {
    for (const b of document.querySelectorAll("#cxSeg button")) b.classList.toggle("on", b.dataset.v === (v === "project" ? "projects" : v));
    $("#vAll").classList.toggle("hidden", v !== "all");
    $("#vProjects").classList.toggle("hidden", v !== "projects");
    $("#vProject").classList.toggle("hidden", v !== "project");
    $("#allTools").classList.toggle("hidden", v !== "all");
    if (push && v !== "project") history.replaceState(null, "", v === "projects" ? "/candidates?view=projects" : "/candidates");
  }
  $("#cxSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b) setView(b.dataset.v);
  });
  $("#backToProjects").addEventListener("click", () => setView("projects"));

  // ---- All candidates -----------------------------------------------------------
  function rowHtml(c, extra = {}) {
    const score = extra.score ?? c.best;
    return `
      <button type="button" class="cx-row" data-id="${esc(c.id)}">
        <span class="cx-avatar" aria-hidden="true">${esc(initials(c.name))}</span>
        <span class="cx-main">
          <span class="cx-name">${esc(c.name)}${extra.added ? `<span class="cx-tag">In project</span>` : ""}</span>
          <span class="cx-role">${esc(c.title || "—")}${c.company ? ` · <strong>${esc(c.company)}</strong>` : ""}</span>
          <span class="cx-meta">${[c.location ? esc(c.location) : "", extra.headline ? esc(extra.headline) : c.projects > 1 ? `In ${c.projects} projects` : c.lastProject ? `From: ${esc(c.lastProject)}` : ""].filter(Boolean).join(" · ")}</span>
          ${extra.note ? `<span class="cx-note">${esc(extra.note)}</span>` : ""}
          ${(c.skills || []).length && !extra.headline ? `<span class="cx-skills">${c.skills.slice(0, 4).map((s) => `<span>${esc(s)}</span>`).join("")}</span>` : ""}
        </span>
        ${score != null ? `<span class="cx-score v-${verdictOf(score)}" title="Best fit score">${score}</span>` : ""}
      </button>`;
  }

  function renderAll() {
    const q = $("#q").value.trim().toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    let list = candidates.filter((c) => {
      if (!terms.length) return true;
      const hay = [c.name, c.title, c.company, c.location, c.lastProject, ...(c.skills || [])].join(" ").toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    const sort = $("#sort").value;
    list = list.sort((a, b) =>
      sort === "fit" ? (b.best ?? 0) - (a.best ?? 0) : sort === "name" ? String(a.name).localeCompare(String(b.name)) : (b.firstSeenAt || 0) - (a.firstSeenAt || 0));
    $("#allList").innerHTML = !candidates.length
      ? empty("No candidates yet", "Run a search and every candidate you unlock is saved here for good.")
      : list.length ? list.map((c) => rowHtml(c)).join("") : `<p class="muted cx-none">No candidates match “${esc(q)}”.</p>`;
  }
  let qTimer;
  $("#q").addEventListener("input", () => { clearTimeout(qTimer); qTimer = setTimeout(renderAll, 120); });
  $("#sort").addEventListener("change", renderAll);

  const empty = (title, text) => `
    <div class="cx-empty">
      <h3>${esc(title)}</h3>
      <p class="muted">${esc(text)}</p>
      <a class="btn-primary cx-empty-btn" href="/app">Start sourcing</a>
    </div>`;

  // ---- Projects -----------------------------------------------------------------
  function renderProjects() {
    $("#projectList").innerHTML = projects.length
      ? projects.map((p) => `
        <button type="button" class="cx-proj" data-id="${esc(p.id)}">
          <span class="cx-proj-title">${esc(p.title)}</span>
          <span class="cx-proj-meta">${[p.location, fmtDay(p.createdAt)].filter(Boolean).map(esc).join(" · ")}</span>
          <span class="cx-proj-stats">
            ${p.shortlisted ? `<span class="s-added"><b>${p.shortlisted}</b> added</span>` : ""}
            <span><b>${p.candidates}</b> candidates</span>
            ${p.strong ? `<span class="s-strong"><b>${p.strong}</b> strong</span>` : ""}
            ${p.good ? `<span class="s-good"><b>${p.good}</b> good</span>` : ""}
          </span>
        </button>`).join("")
      : empty("No projects yet", "Each search you run becomes a project, with its shortlist saved here.");
  }

  let currentProject = null;
  let projectTab = "added";
  function renderProjectList() {
    const p = currentProject;
    if (!p) return;
    const sl = p.shortlisted || {};
    const all = p.items || [];
    const addedItems = all.filter((s) => sl[s.profile.id]).sort((a, b) => (sl[b.profile.id].addedAt || 0) - (sl[a.profile.id].addedAt || 0));
    $("#countAdded").textContent = addedItems.length || "";
    $("#countResults").textContent = all.length || "";
    for (const b of document.querySelectorAll("#projectSeg button")) b.classList.toggle("on", b.dataset.v === projectTab);
    const list = projectTab === "added" ? addedItems : all;
    const row = (s) => rowHtml(
      { id: s.profile.id, name: s.profile.name, title: s.profile.title, company: s.profile.company, location: s.profile.location },
      { score: s.evaluation.fit_score, headline: s.evaluation.headline, added: projectTab === "results" && !!sl[s.profile.id], note: sl[s.profile.id]?.note },
    );
    $("#projectList2").innerHTML = list.length ? list.map(row).join("")
      : projectTab === "added"
        ? `<div class="cx-empty"><h3>No one added yet</h3><p class="muted">In your search results, use “Add to project” on the candidates you want to keep for this job. Add a note to remember why.</p><button type="button" class="btn-secondary" data-goto="results">See all results</button></div>`
        : `<p class="muted cx-none">No candidates in this project.</p>`;
  }
  $("#projectSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b) { projectTab = b.dataset.v; renderProjectList(); }
  });
  $("#projectList2").addEventListener("click", (e) => {
    if (e.target.closest("[data-goto=results]")) { projectTab = "results"; renderProjectList(); }
  });

  async function openProject(id) {
    setView("project", false);
    history.replaceState(null, "", `/candidates?project=${encodeURIComponent(id)}`);
    $("#projectHead").innerHTML = `<div class="muted">Loading…</div>`;
    $("#projectList2").innerHTML = "";
    const res = await fetch(`/api/me/projects?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) { $("#projectHead").innerHTML = `<p class="note err">Couldn't open that project.</p>`; return; }
    const p = await res.json();
    currentProject = p;
    projectTab = Object.keys(p.shortlisted || {}).length ? "added" : "results";
    $("#projectHead").innerHTML = `
      <h2>${esc(p.title)}</h2>
      <div class="muted">${[p.location, p.arrangement && p.arrangement[0].toUpperCase() + p.arrangement.slice(1), `${p.searches} search${p.searches === 1 ? "" : "es"}`, `Updated ${fmtDay(p.updatedAt)}`].filter(Boolean).map(esc).join(" · ")}</div>`;
    renderProjectList();
  }
  $("#projectList").addEventListener("click", (e) => {
    const b = e.target.closest(".cx-proj");
    if (b) openProject(b.dataset.id);
  });

  // ---- Candidate drawer -----------------------------------------------------------
  async function openCandidate(id) {
    $("#drawerBody").innerHTML = `<div class="muted" style="padding:30px 4px">Loading…</div>`;
    $("#drawer").classList.remove("hidden");
    $("#scrim").classList.remove("hidden");
    document.body.classList.add("cx-locked");
    const res = await fetch(`/api/me/candidates?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) { $("#drawerBody").innerHTML = `<p class="note err">Couldn't load this candidate.</p>`; return; }
    const c = await res.json();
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
          <div class="cx-role">${esc(p.title || "—")}${p.company ? ` · <strong>${esc(p.company)}</strong>` : ""}</div>
          <div class="cx-meta">${[p.location, p.years_experience != null ? `${p.years_estimated ? "~" : ""}${p.years_experience} yrs experience` : "", `Added ${fmtDay(c.firstSeenAt)}`].filter(Boolean).map(esc).join(" · ")}</div>
        </div>
      </div>
      ${links ? `<div class="cx-links">${links}</div>` : ""}
      <h5>Projects</h5>
      <div class="cx-d-projects">${(c.projects || []).slice().reverse().map((x) => `
        <button type="button" class="cx-d-proj" data-project="${esc(x.projectId || x.runId)}">
          <span class="cx-score sm v-${esc(x.verdict || verdictOf(x.fit_score))}">${x.fit_score}</span>
          <span><b>${esc(x.title)}${x.shortlisted ? ` <span class="cx-tag">In project</span>` : ""}</b><span class="muted">${esc(x.headline || "")}${x.headline ? " · " : ""}${fmtDay(x.at)}</span>${x.note ? `<span class="cx-note">${esc(x.note)}</span>` : ""}</span>
        </button>`).join("")}</div>
      ${p.summary ? `<h5>Summary</h5><p>${esc(p.summary)}</p>` : ""}
      <h5>Experience</h5>
      ${(p.experience || []).length ? `<ul class="timeline">${p.experience.map((x) => `
        <li><div><strong>${esc(x.title || "—")}</strong>${x.company ? ` · ${esc(x.company)}` : ""}</div>
        <div class="when">${x.location ? `${esc(x.location)} · ` : ""}${fmtMonth(x.start)}${x.start || x.end ? " – " : ""}${fmtMonth(x.end)}</div>
        ${x.summary ? `<div class="sum">${esc(x.summary)}</div>` : ""}</li>`).join("")}</ul>` : `<p class="muted">Not listed</p>`}
      <h5>Education</h5>
      ${(p.education || []).length ? p.education.map((x) => `<div>${esc(x.school || "—")}${(x.degrees || []).length || (x.majors || []).length ? ` · ${esc([...(x.degrees || []), ...(x.majors || [])].join(", "))}` : ""}</div>`).join("") : `<p class="muted">Not listed</p>`}
      <h5>Skills</h5>
      <div class="cx-skills wrap">${(p.skills || []).map((s) => `<span>${esc(s)}</span>`).join("") || `<span class="muted">Not listed</span>`}</div>
      <h5>Contact</h5>
      <div>${contact.length ? contact.join(" · ") : `<span class="muted">${ct.masked ? "Contact details aren't included with this profile" : "No contact details on record"}</span>`}</div>`;
  }
  function closeDrawer() {
    $("#drawer").classList.add("hidden");
    $("#scrim").classList.add("hidden");
    document.body.classList.remove("cx-locked");
  }
  document.addEventListener("click", (e) => {
    const row = e.target.closest(".cx-row");
    if (row) return openCandidate(row.dataset.id);
    const pj = e.target.closest(".cx-d-proj");
    if (pj) { closeDrawer(); openProject(pj.dataset.project); }
  });
  $("#closeDrawer").addEventListener("click", closeDrawer);
  $("#scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

  // ---- Load ---------------------------------------------------------------------
  (async () => {
    const user = await window.prospectlyAuth.requireUser();
    if (user) {
      $("#menuWho").innerHTML = `<strong>${esc(user.profile?.full_name || user.email || "")}</strong>${esc(user.profile?.company || user.email || "")}`;
      $("#menuWho").classList.remove("hidden");
      $("#signOut").classList.remove("hidden");
    }
    const get = (u) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [cs, ps, acct] = await Promise.all([get("/api/me/candidates"), get("/api/me/projects"), get("/api/me/account")]);
    candidates = cs?.candidates || [];
    projects = ps?.projects || [];
    $("#countAll").textContent = candidates.length || "";
    $("#countProjects").textContent = projects.length || "";
    if (acct) {
      const pill = $("#creditsPill");
      pill.textContent = `${acct.balance.toLocaleString()} credit${acct.balance === 1 ? "" : "s"}`;
      pill.classList.toggle("low", acct.balance < 5);
      pill.classList.remove("hidden");
    }
    renderAll();
    renderProjects();
    const params = new URLSearchParams(location.search);
    if (params.get("project")) openProject(params.get("project"));
    else setView(params.get("view") === "projects" ? "projects" : "all", false);
  })();
})();
