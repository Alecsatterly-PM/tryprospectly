const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let rows = [];
let open = null;

// Admins sign in like everyone else; the server only allows Next Hustle admin emails.
// (auth.js adds the signed-in user's token to every /api request.)
async function api(url, opts = {}) {
  const res = await fetch(url, { cache: "no-store", ...opts });
  if (res.status === 401 || res.status === 403) {
    const body = await res.json().catch(() => ({}));
    locked(body.error || "Sign in with your Next Hustle email to continue.");
    throw new Error("locked");
  }
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}
function locked(msg) {
  $("#lockedMsg").textContent = msg;
  $("#locked").classList.remove("hidden");
  $("#adminBody").classList.add("hidden");
  document.documentElement.classList.remove("auth-pending");
}
$("#switchAccount").addEventListener("click", async () => {
  await window.prospectlyAuth?.client?.auth.signOut();
  location.href = `/login?next=${encodeURIComponent("/admin.html")}`;
});

async function load() {
  $("#error").classList.add("hidden");
  try {
    const data = await api("/api/admin/runs");
    rows = data.runs;
    renderTiles(data);
    renderRows();
  } catch (e) {
    if (e.message !== "locked") { $("#error").textContent = e.message; $("#error").classList.remove("hidden"); }
    $("#rows").innerHTML = "";
  }
}

// Tabs
let searchesLoaded = false;
function showTab(tab) {
  document.querySelectorAll(".admin-tabs button").forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
  $("#tabAccounts").classList.toggle("hidden", tab !== "accounts");
  $("#tabSearches").classList.toggle("hidden", tab !== "searches");
  if (tab === "searches" && !searchesLoaded) { searchesLoaded = true; load(); }
  try { history.replaceState(null, "", tab === "searches" ? "#searches" : location.pathname); } catch {}
}
document.querySelector(".admin-tabs").addEventListener("click", (e) => { const b = e.target.closest("button[data-tab]"); if (b) showTab(b.dataset.tab); });

function renderTiles(data) {
  const done = rows.filter((r) => r.status === "done");
  const credits = rows.reduce((n, r) => n + (r.creditsSpent || 0), 0);
  const latest = rows.find((r) => r.creditsRemaining != null);
  const tiles = [
    ["Searches", rows.length],
    ["Completed", done.length],
    ["Credits spent", credits],
    ["Profiles in library", data.savedProfiles ?? "—"],
    ["Reused from library", rows.reduce((n, r) => n + (r.fromSaved || 0), 0)],
    ["Credits left", latest ? latest.creditsRemaining : "—"],
  ];
  $("#tiles").innerHTML = tiles.map(([k, v]) => `<div class="tile"><div class="v">${esc(typeof v === "number" ? v.toLocaleString() : v)}</div><div class="k">${esc(k)}</div></div>`).join("");
}

const fmtWhen = (t) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const n = (v) => (v == null ? "—" : Number(v).toLocaleString());

function renderRows() {
  const q = $("#filter").value.trim().toLowerCase();
  const list = rows.filter((r) => !q || `${r.title} ${r.location || ""} ${r.userEmail || ""}`.toLowerCase().includes(q));
  if (!list.length) {
    $("#rows").innerHTML = `<tr><td colspan="7" class="muted">${rows.length ? "No searches match this filter." : "No searches yet. Searches run after this page was added appear here; earlier ones may be missing their job brief."}</td></tr>`;
    return;
  }
  $("#rows").innerHTML = list.map((r) => `
    <tr class="run ${open === r.id ? "open" : ""}" data-id="${esc(r.id)}">
      <td class="when">${fmtWhen(r.startedAt)}<div class="sub">${r.durationMs ? Math.round(r.durationMs / 1000) + "s" : ""}</div></td>
      <td><div class="stitle">${esc(r.title)}</div><div class="sub">${esc(r.location || "")}${r.remote ? " · remote OK" : ""}${r.demo ? " · demo" : ""}${r.userEmail ? ` · ${esc(r.userEmail)}` : ""}</div></td>
      <td><span class="status ${esc(r.status)}">${esc(r.status)}</span>${r.error ? `<div class="sub" style="color:var(--danger);max-width:260px">${esc(r.error)}</div>` : ""}</td>
      <td class="num">${n(r.matchCount)}</td>
      <td class="num">${n(r.screened)}<div class="sub">${r.screened != null ? `${n(r.fromSaved)} saved · ${n(r.bought)} new` : ""}</div></td>
      <td class="num">${n(r.creditsSpent)}</td>
      <td>${r.top ? `${esc(r.top.name)} <span class="sub">${r.top.score} · ${esc(r.top.verdict)}</span>` : `<span class="muted">—</span>`}</td>
    </tr>
    ${open === r.id ? `<tr><td colspan="7" class="detail" id="detail">Loading…</td></tr>` : ""}`).join("");
  if (open) loadDetail(open);
}

async function loadDetail(id) {
  try {
    const run = await api(`/api/admin/runs?id=${encodeURIComponent(id)}`);
    const el = $("#detail");
    if (el) el.innerHTML = detailHtml(run);
  } catch (e) {
    const el = $("#detail");
    if (el) el.textContent = e.message;
  }
}

function detailHtml(run) {
  const ev = run.events || [];
  const result = ev.find((e) => e.type === "result");
  const plan = ev.find((e) => e.type === "plan")?.plan || result?.plan;
  const job = run.job || {};
  const searchSteps = ev.filter((e) => e.type === "search");
  const returned = result?.returned || (result?.shortlist || []).map((s) => ({
    position: s.rank, name: s.profile.name, title: s.profile.title, company: s.profile.company, location: s.profile.location,
    source: s.saved ? "saved" : "new", fit_score: s.evaluation.fit_score, verdict: s.evaluation.verdict, shortlisted: true,
    linkedin: s.contact?.linkedin, found_by: s.profile.found_by,
  }));
  const field = (k, v) => (v ? `<div><strong>${esc(k)}:</strong> ${esc(v)}</div>` : "");
  return `
    <div class="detail-grid">
      <div class="kv"><h4>Job brief</h4>
        ${field("Source", job.source)}${field("Title", job.title)}${field("Location", job.location)}${job.remote ? field("Remote", "OK") : ""}
        ${field("Experience", job.experience)}${field("Must-haves", job.mustHaves)}${field("Nice-to-haves", job.niceToHaves)}
        ${field("Exclude", job.exclusions)}${field("Company", job.company)}${field("Compensation", job.compensation)}
        ${field("Max new profiles", run.options?.maxNew)}${field("Shortlist size", run.options?.shortlistSize)}
        ${job.description ? `<details><summary>Description</summary><pre>${esc(job.description)}</pre></details>` : ""}
        ${!run.job ? `<div class="muted">Job brief not recorded (search ran before logging was added).</div>` : ""}
      </div>
      <div><h4>Search strategy</h4>${plan ? `<pre>${esc(plan.explanation || plan.role_summary)}</pre>` : `<span class="muted">—</span>`}</div>
      <div><h4>What was searched</h4>${searchSteps.length ? `<ol style="margin:0;padding-left:18px">${searchSteps.map((s) =>
        `<li>${s.source === "saved" ? "Library" : "New"}: ${esc(s.label)} → ${s.returned} ${s.source === "saved" ? "reused" : `unlocked (of ${n(s.total)} matches)`}</li>`).join("")}</ol>` : `<span class="muted">—</span>`}</div>
    </div>
    <h4>Returned (${returned.length}) · highlighted rows made the shortlist</h4>
    ${returned.length ? `<div style="overflow-x:auto"><table class="returned">
      <thead><tr><th>#</th><th>Name</th><th>Title</th><th>Company</th><th>Location</th><th>Source</th><th>Score</th><th>Verdict</th><th>Found by</th><th></th></tr></thead>
      <tbody>${returned.map((r) => `<tr class="${r.shortlisted ? "short" : ""}">
        <td>${r.position}</td><td>${esc(r.name)}</td><td>${esc(r.title || "")}</td><td>${esc(r.company || "")}</td>
        <td>${esc(r.location || "")}</td><td>${esc(r.source)}</td><td>${r.fit_score}</td><td>${esc(r.verdict)}</td>
        <td class="sub">${esc(r.found_by || "")}</td><td>${r.linkedin ? `<a href="${esc(r.linkedin)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ""}</td></tr>`).join("")}</tbody>
    </table></div>
    ${!result?.returned ? `<p class="sub">Only the shortlist was recorded for this search (it ran before full logging was added).</p>` : ""}` : `<span class="muted">Nothing returned.</span>`}`;
}

$("#rows").addEventListener("click", (e) => {
  const tr = e.target.closest("tr.run");
  if (!tr) return;
  open = open === tr.dataset.id ? null : tr.dataset.id;
  renderRows();
});
$("#filter").addEventListener("input", renderRows);
$("#refresh").addEventListener("click", load);

// Signed out? Sign in first (emailed code/link or Google), then come back here.
(async () => {
  const { enabled } = await window.prospectlyAuth.ready;
  if (enabled) {
    const user = await window.prospectlyAuth.getUser();
    if (!user) { location.replace(`/login?next=${encodeURIComponent("/admin.html")}`); return; }
    $("#adminWho").textContent = user.email || "";
  }
  // Nothing shows until the server confirms this is a Next Hustle account.
  const ok = await loadAccounts();
  if (!ok) return;
  $("#adminBody").classList.remove("hidden");
  document.documentElement.classList.remove("auth-pending");
  showTab(location.hash === "#searches" ? "searches" : "accounts");
})();

// ---- Accounts and credits ------------------------------------------------------
let accounts = [];
let periodDays = 30;
const DAY = 864e5;
const money = (v) => `$${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
const ago = (t) => {
  if (!t) return "—";
  const d = Math.floor((Date.now() - t) / DAY);
  return d <= 0 ? "Today" : d === 1 ? "Yesterday" : d < 30 ? `${d} days ago` : fmtDate(t);
};
const PROVIDER = { google: "Google", linkedin_oidc: "LinkedIn", email: "Email code" };

// True when the signed-in person is an admin (the list loaded).
async function loadAccounts() {
  try {
    const data = await api("/api/admin/accounts");
    accounts = data.accounts || [];
    waitlists = data.waitlists || {};
    renderAccounts();
    return true;
  } catch (e) {
    if (e.message !== "locked") { $("#error").textContent = e.message; $("#error").classList.remove("hidden"); document.documentElement.classList.remove("auth-pending"); }
    return false;
  }
}

let waitlists = {};
const visibleAccounts = () => accounts.filter((a) => !a.deleted && ($("#showInternal").checked || !a.internal));

function renderAccounts() {
  const all = visibleAccounts();
  const since = periodDays ? Date.now() - periodDays * DAY : 0;
  const inPeriod = (t) => !!t && t >= since;
  const paying = all.filter((a) => a.purchases > 0);
  const free = all.filter((a) => !a.purchases);
  const newAccts = all.filter((a) => inPeriod(a.createdAt));
  const newFree = newAccts.filter((a) => !a.purchases);
  const firstBuys = all.filter((a) => inPeriod(a.firstPurchaseAt));
  const revenue = all.reduce((s, a) => s + (a.purchaseLog || []).filter((p) => inPeriod(p.at)).reduce((x, p) => x + p.amount, 0), 0);
  const label = periodDays ? `last ${periodDays} days` : "all time";
  const pct = (x, y) => (y ? `${Math.round((x / y) * 100)}%` : "—");
  const tiles = [
    ["Total accounts", all.length, `${free.length} free · ${paying.length} paying`],
    ["New accounts", newAccts.length, label],
    ["New on free plan", newFree.length, `joined ${label}, haven't paid`],
    ["Paying accounts", paying.length, `${pct(paying.length, all.length)} of all accounts`],
    ["First purchases", firstBuys.length, label],
    ["Revenue", money(revenue), `credit packs, ${label}`],
    ["Gmail sending waitlist", waitlists.gmail ?? 0, "asked to be notified (all time)"],
  ];
  $("#acctTiles").innerHTML = tiles.map(([k, v, sub]) => `<div class="tile"><div class="v">${esc(typeof v === "number" ? v.toLocaleString() : v)}</div><div class="k">${esc(k)}</div><div class="tile-sub">${esc(sub)}</div></div>`).join("");
  renderAccountRows();
}

function filteredAccounts() {
  const q = $("#acctSearch").value.trim().toLowerCase();
  const plan = $("#acctPlan").value;
  return visibleAccounts().filter((a) =>
    (plan === "all" || (plan === "paid" ? a.purchases > 0 : !a.purchases)) &&
    (!q || `${a.name || ""} ${a.email || ""} ${a.company || ""}`.toLowerCase().includes(q)));
}

function renderAccountRows() {
  const list = filteredAccounts();
  $("#acctRows").innerHTML = list.length ? list.map((a) => `<tr>
      <td><div class="stitle">${esc(a.name || a.email || a.userId)}</div><div class="sub">${esc([a.name ? a.email : null, a.company].filter(Boolean).join(" · "))}${a.internal ? ` <span class="pill-int">internal</span>` : ""}</div></td>
      <td>${a.purchases ? `<span class="plan paid">Paying</span>${a.autoTopup ? `<div class="sub">Auto top-up on</div>` : ""}` : `<span class="plan free">Free</span>`}${a.testPurchases ? `<div class="sub">${a.testPurchases} test payment${a.testPurchases === 1 ? "" : "s"}</div>` : ""}</td>
      <td class="when">${fmtDate(a.createdAt)}</td>
      <td>${esc(PROVIDER[a.provider] || a.provider || "—")}</td>
      <td class="when">${ago(a.lastSignInAt)}</td>
      <td class="num">${a.purchases || "—"}${a.purchases ? `<div class="sub">${a.creditsBought.toLocaleString()} credits</div>` : ""}</td>
      <td class="num">${a.spent ? money(a.spent) : "—"}</td>
      <td class="num"><b>${a.balance}</b></td>
      <td class="num">${a.used}</td>
    </tr>`).join("") : `<tr><td colspan="9" class="muted">${accounts.length ? "No accounts match." : "No accounts yet."}</td></tr>`;
}

$("#period").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-d]");
  if (!b) return;
  periodDays = Number(b.dataset.d);
  document.querySelectorAll("#period button").forEach((x) => x.classList.toggle("on", x === b));
  renderAccounts();
});
$("#showInternal").addEventListener("change", renderAccounts);
$("#acctSearch").addEventListener("input", renderAccountRows);
$("#acctPlan").addEventListener("change", renderAccountRows);
$("#acctExport").addEventListener("click", () => {
  const head = ["Name", "Email", "Company", "Role", "Plan", "Joined", "Sign-in", "Last sign-in", "Purchases", "Credits bought", "Spent (USD)", "Balance", "Used", "Internal"];
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const iso = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");
  const lines = filteredAccounts().map((a) => [a.name, a.email, a.company, a.role, a.purchases ? "Paying" : "Free", iso(a.createdAt), PROVIDER[a.provider] || a.provider, iso(a.lastSignInAt), a.purchases, a.creditsBought, a.spent, a.balance, a.used, a.internal ? "yes" : ""].map(cell).join(","));
  const blob = new Blob([[head.map(cell).join(","), ...lines].join("\n")], { type: "text/csv" });
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `prospectly-accounts-${iso(Date.now())}.csv` });
  link.click();
});
$("#grantForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await fetch("/api/admin/accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: $("#grantEmail").value.trim(), amount: Number($("#grantAmount").value) }),
  });
  const data = await res.json().catch(() => ({}));
  $("#grantMsg").textContent = res.ok ? `Done. ${data.email} now has ${data.balance} credits.` : data.error || "Couldn't add credits.";
  if (res.ok) { $("#grantAmount").value = ""; loadAccounts(); }
});
