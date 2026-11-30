// Activity: what happened on your jobs while you were away, newest first.
// Opening the page marks everything as read (the nav badge clears).
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const jobUrl = (pid, tab) => `/jobs?project=${encodeURIComponent(pid)}${tab ? `&tab=${tab}` : ""}`;
  const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const dayKey = (t) => new Date(t).toDateString();
  function dayLabel(t) {
    const d = new Date(t), today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
  }
  const shortDay = (t) => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  const IC = {
    feedback: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    alert: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a1.9 1.9 0 0 0 3.4 0"/>',
  };
  const icon = (k) => `<span class="act-ic act-ic-${k}" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${IC[k]}</svg></span>`;

  // One feed row: what happened, a line of detail, and where to go next.
  function row(e) {
    const job = `<b>${esc(e.title || "a job")}</b>`;
    let ic, head, detail = "", cta = "";
    if (e.type === "feedback") {
      ic = "feedback";
      head = `${esc(e.name || "A reviewer")} reviewed ${plural(e.people || 1, "candidate")} for ${job}`;
      const tally = [["yes", "Yes"], ["maybe", "Maybe"], ["no", "No"]].filter(([k]) => e.votes?.[k]).map(([k, l]) => `${e.votes[k]} ${l}`);
      if (e.comments) tally.push(plural(e.comments, "comment"));
      detail = [tally.join(", "), e.names?.length ? e.names.join(", ") + (e.people > e.names.length ? "…" : "") : ""].filter(Boolean).join(" · ");
      cta = `<a class="text-btn" href="${jobUrl(e.projectId, "feedback")}">See feedback</a>`;
    } else if (e.type === "search" && e.auto) {
      ic = "alert";
      head = e.added ? `Weekly alert: ${plural(e.added, "new candidate")} for ${job}` : `Weekly alert: no one new for ${job} this week`;
      detail = e.added ? `Waiting in Suggested · ${e.charged ? `${plural(e.charged, "credit")} used` : "no credits used"}` : "We'll look again next week.";
      cta = e.added ? `<a class="text-btn" href="${jobUrl(e.projectId)}">Review</a>` : "";
    } else if (e.type === "search") {
      ic = "search";
      head = `Search finished for ${job}`;
      detail = [plural(e.found || 0, "candidate"), e.added ? `${e.added} new to this job` : "", e.charged ? `${plural(e.charged, "credit")} used` : ""].filter(Boolean).join(" · ");
      cta = `<a class="text-btn" href="${jobUrl(e.projectId)}">Open job</a>`;
    } else if (e.type === "alert" && e.outcome === "no_credits") {
      ic = "alert";
      head = `Weekly alert skipped for ${job}`;
      detail = "You were out of credits. Add credits and it runs again next week.";
      cta = `<button type="button" class="text-btn" data-shell-buy>Buy credits</button>`;
    } else return "";
    return `<li class="act-row${e.unread ? " unread" : ""}">${icon(ic)}<div class="act-t"><span class="act-h">${head}</span>${detail ? `<span class="muted sm">${esc(detail)}</span>` : ""}</div><div class="act-side"><span class="muted sm act-time">${time(e.at)}</span>${cta}</div></li>`;
  }

  function renderFeed(items) {
    const el = $("#actFeed");
    if (!items.length) {
      el.innerHTML = `<div class="acct-card act-empty"><h2>Nothing yet</h2><p class="muted">When teammates review candidates you shared, a search finishes, or a weekly alert finds someone new, it shows up here.</p><a class="btn-primary" href="/jobs">Go to your jobs</a></div>`;
      return;
    }
    const groups = [];
    for (const e of items) {
      const k = dayKey(e.at);
      if (groups.at(-1)?.k !== k) groups.push({ k, at: e.at, rows: [] });
      groups.at(-1).rows.push(row(e));
    }
    el.innerHTML = groups.map((g) => `<section class="act-day"><h2 class="act-day-h">${esc(dayLabel(g.at))}</h2><ul class="act-list">${g.rows.join("")}</ul></section>`).join("");
  }

  function renderAlerts(alerts) {
    const list = Object.entries(alerts || {});
    $("#actAlerts").hidden = !list.length;
    $("#actAlertList").innerHTML = list.map(([pid, a]) => `<li><span class="act-t"><a href="${jobUrl(pid)}"><b>${esc(a.title || "Job")}</b></a><span class="muted sm">Up to ${plural(a.maxNew, "new candidate")} a week (${plural(a.maxNew, "credit")} max)${a.nextRunAt ? ` · next ${esc(shortDay(a.nextRunAt))}` : ""}</span></span><a class="text-btn" href="${jobUrl(pid)}">Manage</a></li>`).join("");
  }

  (async () => {
    const user = await window.prospectlyAuth.requireUser();
    if (!user && (await window.prospectlyAuth.ready).enabled) return;
    try {
      const [a, al] = await Promise.all([
        fetch("/api/me/activity", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(r))),
        fetch("/api/me/alerts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { alerts: {} })).catch(() => ({ alerts: {} })),
      ]);
      renderFeed(a.items || []);
      renderAlerts(al.alerts);
      if (a.unread) fetch("/api/me/activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(() => document.dispatchEvent(new CustomEvent("activity-seen"))).catch(() => {});
    } catch {
      $("#actFeed").innerHTML = `<p class="note err">Couldn't load your activity. Reload to try again.</p>`;
    }
  })();
})();
