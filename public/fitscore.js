// The fit score, explained: a sheet that opens from any score badge (search results, the
// job/project view, the hiring manager's review page). The profile stays the main view;
// this is where recruiters and reviewers dig into why someone scored what they did.
//
// window.openFitScore({ name, job, evaluation, foundBy })
//   evaluation: { fit_score, verdict, headline, rationale, strengths, gaps, breakdown, penalty, meets_must_haves }
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const VERDICT = { strong: "Strong match", good: "Good match", possible: "Possible match", weak: "Weak match" };
  const verdictOf = (n) => (n >= 90 ? "strong" : n >= 75 ? "good" : n >= 55 ? "possible" : "weak");

  window.fitBreakdownHtml = (e) => {
    if (!e?.breakdown?.length) return "";
    const rows = e.breakdown.filter((b) => b.weight > 0).sort((a, b) => b.weight - a.weight);
    const skipped = e.breakdown.filter((b) => b.weight === 0).map((b) => b.label.toLowerCase());
    return `<div class="fs-rows">
      ${rows.map((b) => `<div class="fs-row">
        <div class="fs-row-top"><span class="fs-l">${esc(b.label)}</span><span class="fs-w">counts ${b.weight}%</span><span class="fs-g">${b.grade}</span></div>
        <span class="bar"><span style="width:${b.grade}%" class="${b.grade >= 75 ? "hi" : b.grade >= 50 ? "mid" : "lo"}"></span></span>
      </div>`).join("")}
      ${e.penalty ? `<div class="bnote">−${e.penalty} points: missing a must-have</div>` : ""}
      ${skipped.length ? `<div class="bnote muted">Not counted: ${esc(skipped.join(", "))}${skipped.includes("location") ? " (remote role)" : ""}</div>` : ""}
    </div>`;
  };

  let sheet, lastFocus;
  function close() {
    if (!sheet) return;
    sheet.remove(); sheet = null;
    document.body.classList.remove("fs-locked");
    lastFocus?.focus?.();
  }
  window.openFitScore = ({ name = "", job = "", evaluation: e = {}, foundBy = "" } = {}) => {
    close();
    lastFocus = document.activeElement;
    const score = e.fit_score ?? e.fit ?? null;
    const v = e.verdict || (score != null ? verdictOf(score) : "weak");
    const strengths = e.strengths || [], gaps = e.gaps || [];
    sheet = document.createElement("div");
    sheet.className = "fs-wrap";
    sheet.innerHTML = `
      <div class="fs-scrim" data-close></div>
      <section class="fs-sheet" role="dialog" aria-modal="true" aria-labelledby="fsTitle">
        <header class="fs-head">
          <div><h2 id="fsTitle">Fit score${name ? ` · ${esc(name)}` : ""}</h2>${job ? `<div class="muted sm">For ${esc(job)}</div>` : ""}</div>
          <button type="button" class="fs-x" data-close aria-label="Close">×</button>
        </header>
        <div class="fs-body">
          <div class="fs-hero">
            ${score != null ? `<div class="score v-${esc(v)}" style="--p:${score}"><span>${score}</span></div>` : ""}
            <div>
              <span class="verdict ${esc(v)}">${VERDICT[v] || esc(v)}</span>
              ${e.meets_must_haves === false ? ` <span class="tag warn">Missing a must-have</span>` : ""}
              ${e.headline ? `<div class="fs-headline">${esc(e.headline)}</div>` : ""}
            </div>
          </div>
          ${e.rationale ? `<p class="fs-why">${esc(e.rationale)}</p>` : ""}
          ${e.breakdown?.length ? `<h5>How the score adds up</h5>${window.fitBreakdownHtml(e)}` : ""}
          ${strengths.length || gaps.length ? `<div class="sg">
            <div class="pos"><h5>Strengths</h5>${strengths.length ? `<ul>${strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<span class="muted">None noted</span>`}</div>
            <div class="neg"><h5>Gaps to ask about</h5>${gaps.length ? `<ul>${gaps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<span class="muted">No gaps found</span>`}</div>
          </div>` : ""}
          ${foundBy ? `<p class="muted sm fs-found">${/widened/i.test(foundBy) ? "Found outside your radius: " : "Matched on: "}${esc(foundBy.replace(/^(Exact|Broader) titles/, (m) => m.toLowerCase()))}</p>` : ""}
        </div>
      </section>`;
    document.body.appendChild(sheet);
    document.body.classList.add("fs-locked");
    sheet.addEventListener("click", (ev) => { if (ev.target.closest("[data-close]")) close(); });
    sheet.querySelector(".fs-x").focus();
  };
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && sheet) close(); });
})();
