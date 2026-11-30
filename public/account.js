// Account: credits and billing, credit history, writing style, help and sign out.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const day = (t) => (t ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

  function render(a) {
    $("#acctBalance").textContent = a.balance.toLocaleString();
    const pill = $("#creditsPill");
    pill.textContent = `${a.balance.toLocaleString()} credit${a.balance === 1 ? "" : "s"}`;
    pill.classList.remove("hidden");
    const sc = document.getElementById("shellCredits");
    if (sc) sc.textContent = a.balance.toLocaleString();
    const t = a.autoTopup || {};
    $("#acctAuto").innerHTML = t.enabled
      ? `<span><b>Auto top-up is on.</b> Below ${esc(t.threshold)} credits, your card${t.card ? ` (${esc(t.card)})` : ""} is charged $${esc(t.price)} for ${esc(t.credits)} more.</span><button type="button" class="text-btn" data-buy>Change</button>`
      : `<span>Auto top-up is off.</span><button type="button" class="text-btn" data-buy>Turn on</button>`;
    const rows = (a.ledger || []).map((e) => `<li><span class="acct-l-what">${esc(e.reason || (e.delta > 0 ? "Credits added" : "Credits used"))}<span class="muted sm">${day(e.at)}</span></span><b class="${e.delta > 0 ? "plus" : "minus"}">${e.delta > 0 ? "+" : ""}${e.delta}</b></li>`);
    $("#acctLedger").innerHTML = rows.length ? rows.join("") : `<li class="muted">No credit activity yet.</li>`;
  }
  const load = () => fetch("/api/me/account", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((a) => { if (a) render(a); }).catch(() => {});

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-buy]")) window.openBuyCredits?.();
    if (e.target.id === "signOut") window.prospectlyAuth.signOut();
  });
  document.addEventListener("credits-changed", load);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") load(); });

  (async () => {
    const user = await window.prospectlyAuth.requireUser();
    if (user) $("#acctWho").textContent = [user.profile?.full_name, user.profile?.company, user.email].filter(Boolean).join(" · ");
    load();
  })();
})();
