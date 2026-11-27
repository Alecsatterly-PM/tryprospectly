// GitHub activity on candidate profiles (data from /lib/github.js, attached as `github`).
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const mark = '<svg class="gh-mark" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
  const cls = (level) => ({ "Very active": "hi", Active: "ok", Occasional: "mid" })[level] || "low";
  const ago = (iso) => {
    if (!iso) return "";
    const days = Math.round((Date.now() - new Date(iso)) / 864e5);
    if (days < 1) return "today";
    if (days < 31) return `${days} day${days === 1 ? "" : "s"} ago`;
    const m = Math.round(days / 30.4);
    if (m < 12) return `${m} month${m === 1 ? "" : "s"} ago`;
    const y = Math.round(days / 365);
    return `${y} year${y === 1 ? "" : "s"} ago`;
  };

  // Small tag for the card: "GitHub · Active"
  window.ghBadge = (g) => (g?.found && g.level ? `<span class="gh-badge ${cls(g.level)}" title="${esc(`${g.contributions ?? 0} public contributions on GitHub in the last year`)}">${mark}GitHub · ${esc(g.level)}</span>` : "");

  // Section for the full profile.
  window.ghBlock = (g) => {
    if (!g?.found) return "";
    const stat = (v, label) => `<span class="gh-stat"><b>${esc(v)}</b>${esc(label)}</span>`;
    return `<div class="gh-block">
      <div class="gh-head">${mark}<a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.login)}</a>${g.level ? `<span class="gh-badge ${cls(g.level)}">${esc(g.level)}</span>` : ""}${g.lastPush ? `<span class="muted sm">Last pushed code ${esc(ago(g.lastPush))}</span>` : ""}</div>
      <div class="gh-stats">
        ${g.contributions != null ? stat(g.contributions.toLocaleString(), "contributions this year") : ""}
        ${stat(g.repos, g.repos === 1 ? "public repo" : "public repos")}
        ${g.stars ? stat(g.stars.toLocaleString(), g.stars === 1 ? "star" : "stars") : ""}
        ${g.since ? `<span class="gh-stat">On GitHub since <b>${esc(g.since)}</b></span>` : ""}
      </div>
      ${g.languages?.length ? `<div class="gh-langs">${g.languages.map((l) => `<span>${esc(l)}</span>`).join("")}</div>` : ""}
      ${g.top?.length ? `<ul class="gh-repos">${g.top.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>${r.stars ? `<span class="muted sm">★ ${esc(r.stars)}</span>` : ""}${r.language ? `<span class="muted sm">${esc(r.language)}</span>` : ""}${r.description ? `<div class="muted sm">${esc(r.description)}</div>` : ""}</li>`).join("")}</ul>` : ""}
      <p class="muted sm gh-note">Public activity only. Work in private or company repos doesn't show here.</p>
    </div>`;
  };
})();
