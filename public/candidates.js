// Two tabs on one page:
//   /candidates  every candidate this account has unlocked (kept forever), with a job/project filter
//   /jobs        jobs/projects: each job's candidates, the full job details and its market snapshot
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
    candidates: ["Candidates", "Everyone you've unlocked is saved here for good. Filter by job/project to see who came from where."],
    jobs: ["Jobs/Projects", "Every job you've sourced for: the candidates you added, the full job details and a market snapshot from the search."],
  }[MODE];
  $("#pageTitle").textContent = HEAD[0];
  $("#pageSub").textContent = HEAD[1];
  $("#crumb").textContent = `Prospectly / ${HEAD[0]}`;
  document.title = `${HEAD[0]} · Prospectly`;

  $("#menuBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("#menuPop").classList.toggle("hidden") === false;
    $("#menuBtn").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".menu-wrap")) $("#menuPop").classList.add("hidden"); });
  $("#signOut").addEventListener("click", () => window.prospectlyAuth.signOut());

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
      <a class="btn-primary cx-empty-btn" href="/app?new=1">Start sourcing</a>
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
          <span class="cx-meta">${[c.location ? esc(c.location) : "", extra.headline ? esc(extra.headline) : c.projects > 1 ? `In ${c.projects} jobs/projects` : c.lastProject ? `From: ${esc(c.lastProject)}` : ""].filter(Boolean).join(" · ")}</span>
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
      note.innerHTML = `${list.length} candidate${list.length === 1 ? "" : "s"} from <b>${esc(title)}</b>${added ? `, ${added} added to the project` : ""}. <a href="/jobs?project=${encodeURIComponent(filterProject.id)}">Open the job/project</a>`;
      note.classList.remove("hidden");
    } else note.classList.add("hidden");
    $("#allList").innerHTML = !candidates.length
      ? empty("No candidates yet", "Run a search and every candidate you unlock is saved here for good.")
      : list.length
        ? list.map((c) => rowHtml(c, filterProject ? { score: filterProject.scores.get(c.id)?.fit_score, added: !!filterProject.shortlisted[c.id], note: filterProject.shortlisted[c.id]?.note } : {})).join("")
        : `<p class="muted cx-none">${q ? `No candidates match “${esc(q)}”.` : "No candidates in this job/project."}</p>`;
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

  function renderProjects() {
    const totals = projects.reduce((t, p) => ({ c: t.c + (p.candidates || 0), a: t.a + (p.shortlisted || 0), s: t.s + (p.strong || 0) }), { c: 0, a: 0, s: 0 });
    const strip = projects.length ? `
      <div class="jb-strip">
        <div class="jb-kpis">
          <span><b>${projects.length}</b> ${projects.length === 1 ? "job/project" : "jobs/projects"}</span>
          <span><b>${totals.c.toLocaleString()}</b> ${totals.c === 1 ? "candidate" : "candidates"} found</span>
          <span class="k-added"><b>${totals.a}</b> added to projects</span>
          ${totals.s ? `<span class="k-strong"><b>${totals.s}</b> strong ${totals.s === 1 ? "fit" : "fits"}</span>` : ""}
        </div>
        <a class="btn-primary jb-new" href="/app?new=1">+ New search</a>
      </div>` : "";
    $("#projectList").innerHTML = projects.length
      ? strip + `<div class="jb-grid">${projects.map((p) => {
          const arr = p.arrangement ? `<span class="jb-pill a-${esc(p.arrangement)}">${esc(cap(p.arrangement))}</span>` : "";
          return `
        <article class="jb-card" data-id="${esc(p.id)}" tabindex="0" role="button" aria-label="Open ${esc(p.title)}">
          <div class="jb-top">${sourceBadge(p.source)}${arr}</div>
          <h3 class="jb-title">${esc(p.title)}${p.newFeedback ? ` <span class="jb-new-fb" title="New feedback from your shared link">${p.newFeedback} new feedback</span>` : ""}</h3>
          ${p.company ? `<div class="jb-co">${window.coLogo?.(p.company, p.company_domain, "md") || ""}<span>${esc(p.company)}</span></div>` : ""}
          ${p.location ? `<div class="jb-loc" title="${esc(p.location)}">${esc(p.location)}</div>` : ""}
          <div class="jb-people">${faces(p)}</div>
          <div class="jb-stats">
            ${p.shortlisted ? `<span class="jb-stat s-added"><b>${p.shortlisted}</b> added</span>` : `<span class="jb-stat s-none">None added yet</span>`}
            <span class="jb-stat"><b>${p.candidates}</b> ${p.candidates === 1 ? "candidate" : "candidates"}</span>
            ${p.strong ? `<span class="jb-stat s-strong"><b>${p.strong}</b> strong</span>` : ""}
            ${p.best ? `<span class="jb-stat s-best" title="Best fit score">Top fit <b>${p.best}</b></span>` : ""}
          </div>
          <div class="jb-foot">
            <span class="muted">${plural(p.searches || 1, "search", "searches")} · updated ${esc(ago(p.updatedAt || p.createdAt))}</span>
            <span class="jb-actions">
              <a class="jb-again" href="/app?project=${encodeURIComponent(p.id)}" title="Open this job in Sourcing and find more candidates">Search again</a>
              <span class="jb-open" aria-hidden="true">Open ›</span>
            </span>
          </div>
        </article>`;
        }).join("")}</div>`
      : empty("No jobs/projects yet", "Each job you source for becomes a job/project here, with its candidates, details and market snapshot.");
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
  let projectTab = "added";
  let jobTab = "candidates";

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
      { id: s.profile.id, name: s.profile.name, title: s.profile.title, company: s.profile.company, company_domain: s.profile.company_domain, location: s.profile.location, path: pathOf(s.profile) },
      { score: s.evaluation.fit_score, headline: s.evaluation.headline, added: projectTab === "results" && !!sl[s.profile.id], note: sl[s.profile.id]?.note, feedback: p.feedback?.[s.profile.id] },
    );
    $("#projectList2").innerHTML = list.length ? list.map(row).join("")
      : projectTab === "added"
        ? `<div class="cx-empty"><h3>No one added yet</h3><p class="muted">In your search results, use “Add to project” on the candidates you want to keep for this job. Add a note to remember why.</p><button type="button" class="btn-secondary" data-goto="results">See all results</button></div>`
        : `<p class="muted cx-none">No candidates in this job/project.</p>`;
  }
  $("#projectSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b) { projectTab = b.dataset.v; renderProjectList(); }
  });
  $("#projectList2").addEventListener("click", (e) => {
    if (e.target.closest("[data-goto=results]")) { projectTab = "results"; renderProjectList(); }
  });

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-share]");
    if (b) window.openShareFeedback?.(b.dataset.share, currentProject?.title);
  });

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
      <p class="muted sm jd-foot">This is the brief the search ran on. ${p.searches > 1 ? `This job/project has been searched ${p.searches} times; it shows the latest brief.` : ""}</p>`;
  }

  function showJobTab(tab) {
    jobTab = tab;
    for (const b of document.querySelectorAll("#jobTabs button")) b.classList.toggle("on", b.dataset.v === tab);
    $("#jtCandidates").classList.toggle("hidden", tab !== "candidates");
    $("#jtDetails").classList.toggle("hidden", tab !== "details");
    $("#jtInsights").classList.toggle("hidden", tab !== "insights");
    const p = currentProject;
    if (!p) return;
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

  async function openProject(id, tab) {
    if (MODE !== "jobs") { location.href = `/jobs?project=${encodeURIComponent(id)}`; return; }
    setView("project");
    history.replaceState(null, "", `/jobs?project=${encodeURIComponent(id)}`);
    $("#projectHead").innerHTML = `<div class="muted">Loading…</div>`;
    $("#projectList2").innerHTML = "";
    const p = await fetchProject(id);
    if (!p) { $("#projectHead").innerHTML = `<p class="note err">Couldn't open that job/project.</p>`; return; }
    currentProject = p;
    projectTab = Object.keys(p.shortlisted || {}).length ? "added" : "results";
    const j = p.job || {};
    $("#projectHead").innerHTML = `
      <div class="cx-kicker">Job/project</div>
      <h2>${esc(p.title)}</h2>
      ${(() => { const s = projects.find((x) => x.id === p.id) || p; return s.company ? `<div class="jb-co">${window.coLogo?.(s.company, s.company_domain, "md") || ""}<span>${esc(s.company)}</span></div>` : ""; })()}
      <div class="muted">${[p.location, p.arrangement && cap(p.arrangement), `${p.searches} search${p.searches === 1 ? "" : "es"}`, `Updated ${fmtDay(p.updatedAt)}`].filter(Boolean).map(esc).join(" · ")}</div>
      <div class="cx-head-actions">
        <a class="btn-primary jb-again-btn" href="/app?project=${encodeURIComponent(p.id)}">Search again</a>
        <button type="button" class="btn-secondary share-btn" data-share="${esc(p.id)}">Share for feedback</button>
        ${j.sourceUrl ? `<a class="cx-source-link" href="${esc(j.sourceUrl)}" target="_blank" rel="noopener">View original posting ↗</a>` : ""}
      </div>`;
    renderProjectList();
    showJobTab(["candidates", "details", "insights"].includes(tab) ? tab : "candidates");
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
            <button type="button" class="cx-score v-${esc(x.verdict || verdictOf(x.fit_score))}" data-fs-project="${esc(pid)}" aria-label="Fit score ${x.fit_score} for ${esc(x.title)}. See how it was scored">${x.fit_score}</button>
            <div class="cx-d-proj-t">
              <b>${esc(x.title)}${x.shortlisted ? ` <span class="cx-tag">In project</span>` : ""}</b>
              ${x.headline ? `<span class="cx-d-hl">${esc(x.headline)}</span>` : ""}
              <span class="muted sm">Scored ${fmtDay(x.at)}</span>
              ${x.note ? `<span class="cx-note">${esc(x.note)}</span>` : ""}
              <span class="cx-d-acts">
                <button type="button" class="text-btn" data-fs-project="${esc(pid)}">How it was scored ›</button>
                ${cur ? "" : `<button type="button" class="text-btn cx-d-proj-main" data-project="${esc(pid)}">Open job ›</button>`}
              </span>
            </div>
          </div>`;
        }).join("");
      })()}</div>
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
  }
  let drawerCandidate = null;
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
    const row = e.target.closest(".cx-row");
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
  });
  $("#scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

  // ---- Load ---------------------------------------------------------------------
  (async () => {
    const user = await window.prospectlyAuth.requireUser();
    window.__USER = user;
    if (user) {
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
    // Old links (/candidates?project= or ?view=projects) now live under Jobs/Projects.
    if (MODE === "candidates" && (params.get("project") || params.get("view") === "projects")) {
      location.replace(params.get("project") ? `/jobs?project=${encodeURIComponent(params.get("project"))}` : "/jobs");
      return;
    }
    if (MODE === "jobs") {
      renderProjects();
      if (params.get("project")) openProject(params.get("project"), params.get("tab"));
      else setView("projects");
      return;
    }
    $("#jobFilter").innerHTML = `<option value="">All jobs/projects</option>${projects.map((p) => `<option value="${esc(p.id)}">${esc(p.title)}${p.location ? ` · ${esc(p.location)}` : ""}</option>`).join("")}`;
    $("#jobFilter").disabled = !projects.length;
    setView("all");
    if (params.get("job") && projects.some((p) => p.id === params.get("job"))) {
      $("#jobFilter").value = params.get("job");
      await applyJobFilter();
    } else renderAll();
  })();
})();
