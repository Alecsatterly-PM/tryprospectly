// The app's navigation: a left menu on desktop and a bottom tab bar on phones.
// Jobs is home; New job is an action; People is everyone you've unlocked; Account holds
// credits, billing, writing style and policies. Later sections (Activity, Sequences, Team…)
// slot into NAV without a new layout.
(() => {
  const path = location.pathname;
  const params = new URLSearchParams(location.search);
  const here = path.startsWith("/jobs") || (path.startsWith("/app") && params.has("project")) ? "jobs"
    : path.startsWith("/candidates") ? "people"
    : path.startsWith("/account") ? "account"
    : path.startsWith("/app") ? "new" : "";
  const icon = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    jobs: icon('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>'),
    people: icon('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.6c2 .7 3.2 2.5 3.5 5.4"/>'),
    account: icon('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.3-6 8-6s7 2 8 6"/>'),
    plus: icon('<path d="M12 5v14M5 12h14"/>'),
  };
  const NAV = [
    { key: "jobs", label: "Jobs", href: "/jobs", icon: I.jobs },
    { key: "people", label: "People", href: "/candidates", icon: I.people },
  ];
  const link = (n, cls) => `<a class="${cls}${here === n.key ? " on" : ""}" href="${n.href}"${here === n.key ? ' aria-current="page"' : ""}>${n.icon}<span>${n.label}</span></a>`;
  // Starting a new job from the sourcing page itself shouldn't drop the job in progress.
  const newHref = "/app?new=1";

  const side = document.createElement("nav");
  side.className = "shell-side";
  side.setAttribute("aria-label", "Main");
  side.innerHTML = `
    <a class="shell-brand" href="/jobs" aria-label="Prospectly: your jobs"><span class="wordmark">prospectly<span class="wm-dot" aria-hidden="true">.</span></span></a>
    <a class="shell-new${here === "new" && params.has("new") ? " on" : ""}" href="${newHref}">${I.plus}<span>New job</span></a>
    ${NAV.map((n) => link(n, "shell-link")).join("")}
    <div class="shell-foot">
      <div class="shell-credits"><span class="shell-credits-k">Credits</span><span class="shell-credits-row"><b id="shellCredits">—</b><button type="button" class="text-btn" data-shell-buy>Buy more</button></span></div>
      ${link({ key: "account", label: "Account", href: "/account", icon: I.account }, "shell-link")}
    </div>`;

  const tabs = document.createElement("nav");
  tabs.className = "shell-tabs";
  tabs.setAttribute("aria-label", "Main");
  tabs.innerHTML = `
    ${link(NAV[0], "shell-tab")}
    ${link(NAV[1], "shell-tab")}
    <a class="shell-tab shell-tab-new${here === "new" ? " on" : ""}" href="${newHref}"><span class="shell-plus">${I.plus}</span><span>New job</span></a>
    ${link({ key: "account", label: "Account", href: "/account", icon: I.account }, "shell-tab")}`;

  document.body.classList.add("has-shell");
  // On phones the slim top bar stays (logo + credits); its logo goes to your jobs.
  document.querySelectorAll(".topbar .brand").forEach((a) => { a.href = "/jobs"; a.setAttribute("aria-label", "Prospectly: your jobs"); });
  document.body.prepend(side);
  document.body.append(tabs);

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-shell-buy]")) window.openBuyCredits?.();
  });
  const show = (n) => { const el = document.getElementById("shellCredits"); if (el && Number.isFinite(n)) el.textContent = n.toLocaleString(); };
  document.addEventListener("credits-changed", (e) => show(e.detail?.balance));
  // The balance, once signed in.
  (async () => {
    try {
      const { enabled } = await window.prospectlyAuth.ready;
      if (enabled && !(await window.prospectlyAuth.getUser())) return;
      const r = await fetch("/api/me/account", { cache: "no-store" });
      if (r.ok) show((await r.json()).balance);
    } catch {}
  })();
})();
