// Market insights view: renders result.insights (built server-side without spending credits).
window.renderInsights = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const compact = (n) => (n == null ? "—" : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n.toLocaleString());
  const money = (n) => (n == null ? "—" : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`);
  const yrs = (n) => (n == null ? "—" : n < 1 ? `${Math.round(n * 12)} mo` : `${n.toFixed(n < 10 ? 1 : 0)} yrs`);
  const pct = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);

  // A name, a bar and a figure per row (largest first, or natural order for buckets).
  function meterList(rows, { figure = (r) => `${r.count}`, empty = "Not enough data yet" } = {}) {
    if (!rows?.length) return `<p class="muted sm">${empty}</p>`;
    const max = Math.max(...rows.map((r) => r.value ?? r.count), 1);
    return `<div class="meters">${rows.map((r) => {
      const v = r.value ?? r.count;
      const w = v > 0 ? Math.max(2, (v / max) * 100) : 0;
      return `<div class="meter" title="${esc(r.name)}: ${esc(figure(r))}">
        <span class="m-name">${esc(r.name)}</span>
        <span class="m-track"><span class="m-fill" style="width:${w}%"></span></span>
        <span class="m-fig">${esc(figure(r))}</span></div>`;
    }).join("")}</div>`;
  }
  const card = (title, body, note = "") => `<div class="ins-card glass"><h4>${esc(title)}</h4>${body}${note ? `<p class="ins-note">${note}</p>` : ""}</div>`;
  const tile = (label, value, sub = "") => `<div class="ins-tile glass"><div class="t-val">${esc(value)}</div><div class="t-label">${esc(label)}</div>${sub ? `<div class="t-sub">${esc(sub)}</div>` : ""}</div>`;

  function salaryCard(sal) {
    if (!sal) return card("Salary", `<p class="muted sm">Salary data isn't available for this search.</p>`);
    const o = sal.official;
    const lo = o ? o.p10 ?? o.p25 : sal.estimate?.p25;
    const hi = o ? o.p90 ?? o.p75 : sal.estimate?.p75;
    const mid = o ? o.median ?? o.mean : sal.estimate?.median;
    const q1 = o ? o.p25 : null;
    const q3 = o ? o.p75 : null;
    const span = hi && lo ? hi - lo : 0;
    const at = (v) => (span ? ((v - lo) / span) * 100 : 50);
    const bar = lo && hi && mid ? `
      <div class="sal-bar" role="img" aria-label="Salary range ${money(lo)} to ${money(hi)}, median ${money(mid)}">
        <span class="sal-track"></span>
        ${q1 && q3 ? `<span class="sal-iqr" style="left:${at(q1)}%;width:${at(q3) - at(q1)}%"></span>` : ""}
        <span class="sal-mid" style="left:${at(mid)}%"></span>
      </div>
      <div class="sal-axis">
        <span>${money(lo)}<small>${o ? (o.p10 ? "10th pct" : "25th pct") : "low"}</small></span>
        <span class="sal-axis-mid" style="left:${at(mid)}%">${money(mid)}<small>median</small></span>
        <span>${money(hi)}<small>${o ? (o.p90 ? "90th pct" : "75th pct") : "high"}</small></span>
      </div>` : "";
    const source = o
      ? `US Bureau of Labor Statistics, ${esc(o.year || "latest")} wage survey · ${esc(sal.occupation.title)} (${esc(sal.occupation.code)}) · ${esc(o.scope === "metro" ? sal.area : "United States")}${o.employment ? ` · ${compact(o.employment)} people employed in this occupation here` : ""}`
      : `<span class="est">Estimate, not from salary data.</span> Claude's estimate of base pay for ${esc(sal.occupation?.title || "this role")} in ${esc(sal.area)}.${sal.blsConfigured ? "" : " Official government figures appear once a free BLS key is added."}`;
    const posted = sal.posted ? `<p class="sal-posted">This job: <b>${esc(sal.posted)}</b></p>` : "";
    return card(o ? "Salary in this market" : "Salary (estimate)", `${bar}${posted}`, source);
  }

  return function render(el, ins) {
    if (!ins) {
      el.innerHTML = `<div class="glass ins-empty">Market insights aren't available for this search.</div>`;
      return;
    }
    const t = ins.talent || {};
    const mc = ins.supply?.matchCount;
    const s = ins.sample || {};
    const salMid = ins.salary?.official?.median ?? ins.salary?.official?.mean ?? ins.salary?.estimate?.median;
    const sampleNote = `Talent figures are based on ${t.sampleSize} matching profiles for this role.`;

    el.innerHTML = `
      <div class="ins-head">
        <div>
          <div class="ins-hero">${mc ? compact(mc.total) : "—"}</div>
          <div class="ins-hero-label">${mc ? `people match: ${esc(mc.label.charAt(0).toLowerCase() + mc.label.slice(1))}` : "Total market size wasn't counted for this search"}</div>
        </div>
        <span class="pill">No credits used</span>
      </div>

      <div class="ins-tiles">
        ${tile("Median experience", yrs(t.experience?.medianYears))}
        ${tile("Median time in current role", yrs(t.tenure?.medianCurrentYears))}
        ${tile("4+ years in current role", pct(t.tenure?.fourPlusShare), "often more open to a move")}
        ${tile("Typical time per job", yrs(t.tenure?.medianPerJobYears))}
        ${tile(ins.salary?.official ? "Median salary" : "Median salary (est.)", salMid ? `$${Math.round(salMid / 1000)}K` : "—")}
      </div>

      <div class="ins-grid">
        ${salaryCard(ins.salary)}
        ${card("Where they work now", meterList(t.employers), "Current employers of the people in this talent pool.")}
        ${card("Where they worked before", meterList(t.pastEmployers), "Companies this talent came from: good places to source next.")}
        ${card("Industries", meterList(t.industries, { figure: (r) => pct(r.share) }))}
        ${card("Top skills", meterList(t.skills, { figure: (r) => pct(r.share) }), "Share of profiles listing each skill. Skills are self-reported, so treat gaps loosely.")}
        ${card("Time in current role", meterList(t.tenure?.currentRole))}
        ${card("Total experience", meterList(t.experience?.buckets))}
        ${card("Seniority", meterList(t.seniority, { figure: (r) => pct(r.share) }))}
        ${card("Education", meterList(t.education, { figure: (r) => pct(r.share) }))}
        ${card("Where they live", meterList(t.locations))}
        ${ins.titles?.length ? card("Title market", meterList(ins.titles, { figure: (r) => compact(r.count) }), "How many profiles worldwide carry each title in this search.") : ""}
        ${ins.supply?.steps?.length ? card("How the search narrowed", meterList(ins.supply.steps.map((x) => ({ name: x.label, count: x.total })), { figure: (r) => compact(r.count) }), "People available at each step of the search.") : ""}
      </div>
      <p class="ins-foot">${sampleNote} Open job postings (true demand) aren't included; the employer lists show who currently employs this talent.</p>`;
  };
})();

// Loaded after the page appears: draw insights for a search that was restored before this arrived.
try {
  const box = document.querySelector("#insights");
  if (typeof lastResult !== "undefined" && lastResult?.insights && box && !box.children.length) window.renderInsights(box, lastResult.insights);
} catch {}
