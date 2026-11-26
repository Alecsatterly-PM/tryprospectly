const $ = (s) => document.querySelector(s);
const form = $("#jobForm");
const DRAFT_KEY = "sourcing-agent:draft";
const STAR_KEY = "sourcing-agent:starred";

let lastResult = null;
let filter = "all";
let starred = new Set(load(STAR_KEY, []));

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---- Draft persistence -----------------------------------------------------
function readForm() {
  const fd = new FormData(form);
  const job = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
  job.remote = form.remote.checked;
  return job;
}
function restoreDraft() {
  const d = load(DRAFT_KEY, null);
  if (!d) return;
  for (const [k, v] of Object.entries(d)) {
    const el = form.elements[k];
    if (!el) continue;
    if (el.type === "checkbox") el.checked = !!v; else el.value = v;
  }
}
form.addEventListener("input", () => save(DRAFT_KEY, readForm()));
$("#clearBtn").addEventListener("click", () => { form.reset(); save(DRAFT_KEY, null); });
restoreDraft();

let SCORING = null;
const WEIGHTS_KEY = "sourcing-agent:weights";

function renderWeights(values) {
  $("#weights").innerHTML = SCORING.criteria.map((c) => `
    <label class="wrow" title="${esc(c.help)}"><span>${esc(c.label)}</span>
      <input type="range" min="0" max="50" step="1" data-w="${c.key}" value="${values[c.key] ?? SCORING.defaults[c.key]}" />
      <output>${values[c.key] ?? SCORING.defaults[c.key]}</output></label>`).join("");
  $("#penalty").textContent = SCORING.mustHavePenalty;
  updateWeightTotals();
}
function currentWeights() {
  const w = {};
  document.querySelectorAll("[data-w]").forEach((i) => (w[i.dataset.w] = Number(i.value)));
  return w;
}
function updateWeightTotals() {
  const w = currentWeights();
  const total = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  document.querySelectorAll(".wrow").forEach((row) => {
    const i = row.querySelector("input");
    row.querySelector("output").textContent = `${Math.round((Number(i.value) / total) * 100)}%`;
  });
  const top = SCORING.criteria.slice().sort((a, b) => w[b.key] - w[a.key]).slice(0, 2).map((c) => c.label.toLowerCase());
  $("#weightsSummary").textContent = `· ${top.join(", ")} count most`;
  $("#weightsTotal").textContent = "Percentages are relative; they're rescaled to 100%.";
}
document.addEventListener("input", (e) => {
  if (!e.target.matches("[data-w]")) return;
  updateWeightTotals();
  save(WEIGHTS_KEY, currentWeights());
});
$("#resetWeights").addEventListener("click", () => { renderWeights(SCORING.defaults); save(WEIGHTS_KEY, null); });

fetch("/api/config").then((r) => r.json()).then((c) => {
  SCORING = c.scoring;
  if (SCORING) renderWeights(load(WEIGHTS_KEY, null) || SCORING.defaults);
  const b = $("#modeBadge");
  if (c.demo) { b.textContent = "Demo mode: sample data"; b.classList.remove("hidden"); }
  else if (!c.hasPdlKey || !c.hasAnthropicKey) {
    b.textContent = `Missing ${[!c.hasPdlKey && "PDL_API_KEY", !c.hasAnthropicKey && "ANTHROPIC_API_KEY"].filter(Boolean).join(" & ")}`;
    b.classList.remove("hidden");
  }
}).catch(() => {});

// ---- Run the agent ---------------------------------------------------------
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const job = readForm();
  const options = { maxNew: Number(job.maxNew) || 10, shortlistSize: Number(job.shortlistSize) || 10, weights: SCORING ? currentWeights() : undefined };
  delete job.maxNew; delete job.shortlistSize; delete job.poolSize;

  setRunning(true);
  try {
    // Start the run in the background, then poll for progress. A run can take a few
    // minutes, longer than a single serverless request is allowed to stay open.
    const id = crypto.randomUUID();
    const res = await fetch("/api/source/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, job, options }),
    });
    if (!res.ok && res.status !== 202) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed (${res.status})`);
    }
    await pollRun(id);
  } catch (err) {
    showError(err.message);
  } finally {
    setRunning(false);
  }
});

async function pollRun(id) {
  const started = Date.now();
  let seen = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const res = await fetch(`/api/source/status?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (res.status === 404) {
      if (Date.now() - started > 60_000) throw new Error("The sourcing run never started. Check the server logs.");
      continue;
    }
    if (!res.ok) throw new Error(`Status check failed (${res.status})`);
    const run = await res.json();
    for (const evt of run.events.slice(seen)) handleEvent(evt);
    seen = run.events.length;
    if (run.status !== "running") return;
    if (Date.now() - run.updatedAt > 5 * 60_000) throw new Error("The sourcing run stopped responding. Please try again.");
  }
}

function setRunning(on) {
  $("#runBtn").disabled = on;
  $("#runBtn").textContent = on ? "Sourcing…" : "Find candidates";
  if (on) {
    $("#empty").classList.add("hidden");
    $("#error").classList.add("hidden");
    $("#planBox").classList.add("hidden");
    $("#resultsHead").classList.add("hidden");
    $("#cards").innerHTML = "";
    $("#progressLog").innerHTML = "";
    $("#progressTitle").textContent = "Working…";
    $("#progress").classList.remove("hidden", "done");
  }
}

function log(msg) {
  const li = document.createElement("li");
  li.textContent = msg;
  $("#progressLog").appendChild(li);
}

function handleEvent(evt) {
  switch (evt.type) {
    case "status":
      $("#progressTitle").textContent = evt.message;
      if (evt.step !== "rank" || evt.message.startsWith("Screening")) log(evt.message);
      break;
    case "plan":
      log(`Plan ready: ${evt.plan.title_variants.length} title variants, ${evt.plan.must_have_skills.length} must-have skills.`);
      renderPlan(evt.plan, []);
      break;
    case "cache":
      log(`You have ${evt.saved.toLocaleString()} saved profiles; ${evt.relevant.toLocaleString()} have relevant titles and will be skipped in PDL.`);
      break;
    case "search":
      if (evt.source === "saved") log(`→ ${evt.returned} matching profiles reused from your saved profiles (free). Pool: ${evt.poolSoFar}.`);
      else log(`→ ${evt.returned} new profiles bought from PDL (${evt.total.toLocaleString()} unbought matches at this step). Pool: ${evt.poolSoFar}.`);
      if (evt.creditsRemaining != null) showCredits(evt.creditsRemaining);
      break;
    case "result":
      lastResult = evt;
      $("#progress").classList.add("done");
      $("#progressTitle").textContent = `Done in ${(evt.stats.ms / 1000).toFixed(0)}s`;
      renderPlan(evt.plan, evt.queries);
      renderResults();
      break;
    case "error":
      showError(evt.message);
      break;
  }
}

function showError(msg) {
  $("#progress").classList.add("hidden");
  const el = $("#error");
  el.textContent = msg;
  el.classList.remove("hidden");
}

// ---- Plan panel ------------------------------------------------------------
function chips(arr, cls = "") {
  return arr?.length ? `<div class="chips">${arr.map((x) => `<span class="chip ${cls}">${esc(x)}</span>`).join("")}</div>` : `<span class="muted">—</span>`;
}
function renderPlan(plan, queries) {
  const loc = plan.location || {};
  const locStr = [loc.locality, loc.region, loc.country].filter(Boolean).join(", ") + (loc.remote_ok ? " · remote OK" : "");
  const yrs = plan.min_years_experience != null || plan.max_years_experience != null
    ? `${plan.min_years_experience ?? 0}${plan.max_years_experience != null ? "–" + plan.max_years_experience : "+"} yrs` : "any";
  $("#planSummary").textContent = `· ${plan.role_summary}`;
  $("#planBody").innerHTML = `
    <p>${esc(plan.explanation)}</p>
    <div class="plan-grid">
      <div><h4>Titles searched</h4>${chips(plan.title_variants, "acc")}</div>
      <div><h4>Must-have skills</h4>${chips(plan.must_have_skills, "acc")}</div>
      <div><h4>Nice-to-have skills</h4>${chips(plan.nice_to_have_skills)}</div>
      <div><h4>Seniority · Experience</h4>${chips([...plan.seniority_levels, yrs])}</div>
      <div><h4>Location</h4>${chips([locStr || "anywhere"])}</div>
      <div><h4>Industries</h4>${chips(plan.industries)}</div>
      ${plan.domain?.name ? `<div style="grid-column:1/-1"><h4>${esc(plan.domain.name)} experience${plan.domain.required ? " (required)" : ""}: people who worked at</h4>${chips(plan.domain.companies)}</div>` : ""}
      <div><h4>Excluded</h4>${chips([...plan.exclude_titles, ...plan.exclude_companies])}</div>
      <div><h4>Screening criteria</h4><ol style="margin:0;padding-left:18px">${plan.evaluation_criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ol></div>
    </div>
    ${queries.length ? `<div class="queries"><h4>People Data Labs queries</h4>${queries.map((q) => `
      <details><summary>${esc(q.label)}: ${q.returned} pulled of ${q.total.toLocaleString()} matches</summary>
      <pre>${esc(JSON.stringify(q.query, null, 2))}</pre></details>`).join("")}</div>` : ""}`;
  $("#planBox").classList.remove("hidden");
}

// ---- Results ---------------------------------------------------------------
document.querySelectorAll("#filterSeg button").forEach((b) =>
  b.addEventListener("click", () => {
    filter = b.dataset.f;
    document.querySelectorAll("#filterSeg button").forEach((x) => x.classList.toggle("on", x === b));
    renderResults();
  }),
);

function showCredits(n) {
  $("#creditsLeft").textContent = `PDL credits left on your account: ${n.toLocaleString()}.`;
}

function renderResults() {
  if (!lastResult) return;
  const { shortlist, stats } = lastResult;
  $("#resultsHead").classList.remove("hidden");
  if (!shortlist.length) {
    $("#resultsTitle").textContent = "No candidates found";
    $("#resultsStats").textContent = "Try a broader title, a wider location, or fewer must-haves.";
    $("#cards").innerHTML = "";
    return;
  }
  const c = stats.counts;
  const mc = stats.matchCount;
  $("#resultsTitle").textContent = mc
    ? `Top ${shortlist.length} of ${mc.total.toLocaleString()} people who match`
    : `Top ${shortlist.length} candidates`;
  const parts = [];
  if (mc) parts.push(`${mc.total.toLocaleString()} people in People Data Labs match (${mc.label.toLowerCase()})`);
  else if (stats.bought === 0) parts.push("Total match count not available: your saved profiles covered this search, so PDL wasn't called");
  parts.push(`Screened ${stats.screened}: ${stats.fromSaved ?? 0} saved (free) + ${stats.bought ?? 0} new (${stats.creditsSpent ?? stats.bought ?? 0} credits)`);
  parts.push(`${c.strong} strong · ${c.good} good · ${c.possible} possible${c.weak ? ` · ${c.weak} weak` : ""}`);
  $("#resultsStats").textContent = parts.join(" · ");
  if (stats.creditsRemaining != null) showCredits(stats.creditsRemaining);
  const items = shortlist.filter((s) =>
    filter === "all" ? true : filter === "starred" ? starred.has(s.profile.id) : s.evaluation.verdict === filter);
  $("#cards").innerHTML = items.length ? items.map(cardHtml).join("") : `<p class="muted">No candidates in this filter.</p>`;
}

const LOC_HELP = {
  home: "Where they live",
  "home (verified by search)": "Where they live. Your PDL plan hides the exact address, but the search filtered on their home location.",
  "current job": "Location of their current role. Their home location isn't available on your PDL plan.",
  "country only": "Only the country is available on your PDL plan.",
};

function fmtDate(d) {
  if (!d) return "";
  if (d === "present") return "Present";
  const [y, m] = String(d).split("-");
  return m ? new Date(+y, +m - 1).toLocaleString(undefined, { month: "short", year: "numeric" }) : y;
}

function cardHtml(s) {
  const { evaluation: e, profile: p, contact: ct } = s;
  const isStar = starred.has(p.id);
  const links = [
    ct.linkedin && `<a href="${esc(ct.linkedin)}" target="_blank" rel="noopener">LinkedIn ↗</a>`,
    ct.github && `<a href="${esc(ct.github)}" target="_blank" rel="noopener">GitHub ↗</a>`,
  ].filter(Boolean).join("");
  return `
  <article class="card" data-id="${esc(p.id)}">
    <div class="card-main">
      <div class="score v-${e.verdict}" style="--p:${e.fit_score}" title="Fit score"><span>${e.fit_score}</span></div>
      <div>
        <div class="name-row">
          <span class="rank">#${s.rank}</span>
          <span class="name">${esc(p.name)}</span>
          <span class="verdict ${e.verdict}">${e.verdict}</span>
          ${e.meets_must_haves ? "" : `<span class="mh">⚠ missing a must-have</span>`}
          ${s.saved ? `<span class="saved-tag" title="Already paid for in an earlier search; reused at no cost">Saved</span>` : `<span class="new-tag" title="Bought from People Data Labs in this search">New</span>`}
        </div>
        <div class="role">${esc(p.title || "—")}${p.company ? ` · <strong>${esc(p.company)}</strong>` : ""}</div>
        <div class="meta">
          ${p.location ? `<span title="${esc(LOC_HELP[p.location_source] || "")}">📍 ${esc(p.location)}${p.location_source && p.location_source !== "home" && p.location_source !== "home (verified by search)" ? ` <span class="loc-src">(${esc(p.location_source)})</span>` : ""}</span>` : ""}
          ${p.years_experience != null ? `<span ${p.years_estimated ? `title="Estimated from their earliest job"` : ""}>${p.years_estimated ? "~" : ""}${p.years_experience} yrs experience</span>` : ""}
          ${p.company_industry ? `<span>${esc(p.company_industry)}</span>` : ""}
        </div>
        ${p.found_by ? `<div class="found-by ${/widened/i.test(p.found_by) ? "wide" : ""}">Found by: ${esc(p.found_by)}</div>` : ""}
        <div class="headline">${esc(e.headline)}</div>
        <p class="rationale">${esc(e.rationale)}</p>
        ${breakdownHtml(e)}
        <div class="sg">
          <div class="pos"><h5>Strengths</h5><ul>${e.strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
          <div class="neg"><h5>Gaps / questions</h5>${e.gaps.length ? `<ul>${e.gaps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<span class="muted">None noted</span>`}</div>
        </div>
      </div>
      <div class="card-actions">
        <button class="star ${isStar ? "on" : ""}" data-act="star">${isStar ? "★ Starred" : "☆ Star"}</button>
        ${links}
        <button data-act="details">Full profile</button>
      </div>
    </div>
    <div class="card-details hidden">${detailsHtml(p, ct)}</div>
  </article>`;
}

function breakdownHtml(e) {
  if (!e.breakdown) return "";
  const rows = e.breakdown.filter((b) => b.weight > 0).sort((a, b) => b.weight - a.weight);
  const skipped = e.breakdown.filter((b) => b.weight === 0).map((b) => b.label.toLowerCase());
  return `<div class="breakdown">
    ${rows.map((b) => `<div class="brow" title="${esc(b.label)}: graded ${b.grade}/100, counts ${b.weight}% → ${b.points.toFixed(1)} points">
      <span class="bl">${esc(b.label)} <span class="bw">${b.weight}%</span></span>
      <span class="bar"><span style="width:${b.grade}%" class="${b.grade >= 75 ? "hi" : b.grade >= 50 ? "mid" : "lo"}"></span></span>
      <span class="bg">${b.grade}</span></div>`).join("")}
    ${e.penalty ? `<div class="bnote">−${e.penalty} points: missing a must-have</div>` : ""}
    ${skipped.length ? `<div class="bnote muted">Not counted: ${esc(skipped.join(", "))}${skipped.includes("location") ? " (remote role)" : ""}</div>` : ""}
  </div>`;
}

function detailsHtml(p, ct) {
  const contact = [...ct.emails.map((m) => `<a href="mailto:${esc(m)}">${esc(m)}</a>`), ...ct.phones.map(esc)];
  return `
    ${p.headline ? `<h5>Headline</h5><div>${esc(p.headline)}</div>` : ""}
    ${p.summary ? `<h5>Summary</h5><div>${esc(p.summary)}</div>` : ""}
    <h5>Experience</h5>
    ${p.experience.length ? `<ul class="timeline">${p.experience.map((x) => `
      <li><div><strong>${esc(x.title || "—")}</strong>${x.company ? ` · ${esc(x.company)}` : ""}</div>
      <div class="when">${x.location ? `${esc(x.location)} · ` : ""}${fmtDate(x.start)}${x.start || x.end ? " – " : ""}${fmtDate(x.end)}${x.company_size ? ` · ${esc(x.company_size)} employees` : ""}</div>
      ${x.summary ? `<div class="sum">${esc(x.summary)}</div>` : ""}</li>`).join("")}</ul>` : `<span class="muted">Not listed</span>`}
    <h5>Education</h5>
    ${p.education.length ? p.education.map((x) => `<div>${esc(x.school || "—")}${x.degrees.length || x.majors.length ? ` · ${esc([...x.degrees, ...x.majors].join(", "))}` : ""}${x.end ? ` <span class="muted">(${esc(fmtDate(x.end))})</span>` : ""}</div>`).join("") : `<span class="muted">Not listed</span>`}
    <h5>Skills</h5>${chips(p.skills)}
    <h5>Contact</h5><div class="contact">${contact.length ? contact.join(" · ") : `<span class="muted">${ct.masked ? "This person has contact details in PDL, but your PDL plan doesn't include them" : "No contact details in this PDL record"}</span>`}</div>`;
}

$("#cards").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const card = btn.closest(".card");
  const id = card.dataset.id;
  if (btn.dataset.act === "details") {
    const d = card.querySelector(".card-details");
    d.classList.toggle("hidden");
    btn.textContent = d.classList.contains("hidden") ? "Full profile" : "Hide profile";
  } else if (btn.dataset.act === "star") {
    starred.has(id) ? starred.delete(id) : starred.add(id);
    save(STAR_KEY, [...starred]);
    const on = starred.has(id);
    btn.classList.toggle("on", on);
    btn.textContent = on ? "★ Starred" : "☆ Star";
  }
});

// ---- CSV export ------------------------------------------------------------
$("#exportBtn").addEventListener("click", () => {
  if (!lastResult?.shortlist.length) return;
  const cols = ["Rank", "Name", "Score", "Verdict", "Meets must-haves", "Title", "Company", "Location", "Years exp", "Why", "Strengths", "Gaps", "LinkedIn", "Emails", "Starred"];
  const rows = lastResult.shortlist.map(({ rank, evaluation: e, profile: p, contact: c }) => [
    rank, p.name, e.fit_score, e.verdict, e.meets_must_haves ? "yes" : "no", p.title, p.company, p.location,
    p.years_experience, e.rationale, e.strengths.join("; "), e.gaps.join("; "), c.linkedin, c.emails.join("; "),
    starred.has(p.id) ? "yes" : "",
  ]);
  const csv = [cols, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `shortlist-${(form.elements.title.value || "role").toLowerCase().replace(/\W+/g, "-")}.csv`;
  a.click();
});
