// Buy credits: a small sheet with the four packages. Payment happens on Stripe's hosted
// Checkout page; credits are added by Prospectly's server when Stripe confirms the payment.
(() => {
  const PACKS = [
    { key: "starter", name: "Starter", price: 19, credits: 25 },
    { key: "professional", name: "Professional", price: 69, credits: 100, popular: true },
    { key: "agency", name: "Agency", price: 149, credits: 250 },
    { key: "power", name: "Power Sourcer", price: 299, credits: 500 },
  ];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const per = (p) => `$${(p.price / p.credits).toFixed(2)} per credit`;

  const sheet = document.createElement("div");
  sheet.className = "buy-wrap hidden";
  sheet.innerHTML = `
    <div class="buy-scrim" data-close></div>
    <div class="buy-sheet" role="dialog" aria-modal="true" aria-labelledby="buyTitle">
      <button type="button" class="buy-x" data-close aria-label="Close">×</button>
      <h2 id="buyTitle">Buy credits</h2>
      <p class="muted">1 credit unlocks 1 new candidate. Candidates already in your account are always free. No subscription.</p>
      <div class="buy-grid">${PACKS.map((p) => `
        <button type="button" class="buy-pack ${p.popular ? "pop" : ""}" data-pack="${p.key}">
          ${p.popular ? `<span class="buy-badge">Most popular</span>` : ""}
          <span class="buy-name">${esc(p.name)}</span>
          <span class="buy-price">$${p.price}</span>
          <span class="buy-credits">${p.credits} credits</span>
          <span class="buy-per">${per(p)}</span>
        </button>`).join("")}</div>
      <p class="buy-err note err hidden"></p>
      <p class="buy-foot muted">Secure checkout by Stripe. Need an invoice for a bigger package? Email hello@tryprospectly.com.</p>
    </div>`;
  document.body.appendChild(sheet);

  const toast = document.createElement("div");
  toast.className = "buy-toast hidden";
  toast.setAttribute("role", "status");
  document.body.appendChild(toast);
  function showToast(msg, ms = 6000) {
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(showToast.t);
    showToast.t = setTimeout(() => toast.classList.add("hidden"), ms);
  }

  function open() { sheet.classList.remove("hidden"); sheet.querySelector(".buy-err").classList.add("hidden"); sheet.querySelector(".buy-pack.pop")?.focus(); }
  function close() { sheet.classList.add("hidden"); }
  sheet.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  async function checkout(pack, btn) {
    const err = sheet.querySelector(".buy-err");
    err.classList.add("hidden");
    if (btn) { btn.disabled = true; btn.classList.add("loading"); }
    try {
      const res = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pack }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || "Couldn't start checkout.");
      location.href = data.url;
    } catch (e) {
      open();
      err.textContent = e.message;
      err.classList.remove("hidden");
      if (btn) { btn.disabled = false; btn.classList.remove("loading"); }
    }
  }
  sheet.addEventListener("click", (e) => {
    const b = e.target.closest(".buy-pack");
    if (b) checkout(b.dataset.pack, b);
  });

  // The credits pill opens the sheet.
  const pill = document.getElementById("creditsPill");
  if (pill) {
    pill.classList.add("buy-pill");
    pill.setAttribute("role", "button");
    pill.tabIndex = 0;
    pill.title = "Buy credits";
    pill.addEventListener("click", open);
    pill.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  }
  window.openBuyCredits = open;

  function setPill(n) {
    if (!pill) return;
    pill.textContent = `${n.toLocaleString()} credit${n === 1 ? "" : "s"}`;
    pill.classList.toggle("low", n < 5);
    pill.classList.remove("hidden");
  }

  // Coming back from Stripe, or arriving from a pricing-page button (?buy=professional).
  const params = new URLSearchParams(location.search);
  const clean = () => {
    ["purchase", "session_id", "buy"].forEach((k) => params.delete(k));
    history.replaceState(null, "", location.pathname + (params.toString() ? `?${params}` : ""));
  };
  if (params.get("purchase") === "success") {
    clean();
    showToast("Payment received. Adding your credits…", 20000);
    // Credits arrive by webhook a moment after payment; watch the balance.
    (async () => {
      const get = () => fetch("/api/me/account", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const before = await get();
      const lastRef = before?.ledger?.[0]?.ref;
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const a = await get();
        if (a && a.ledger?.[0]?.ref && a.ledger[0].ref !== lastRef || (a && before && a.balance > before.balance)) {
          setPill(a.balance);
          return showToast(`${a.ledger[0].delta} credits added. You now have ${a.balance}.`);
        }
        if (i === 0 && a?.ledger?.[0]?.ref?.startsWith("stripe:") && Date.now() - a.ledger[0].at < 120000) {
          setPill(a.balance);
          return showToast(`${a.ledger[0].delta} credits added. You now have ${a.balance}.`);
        }
      }
      showToast("Payment received. Your credits will appear in a minute; refresh if they don't.", 10000);
    })();
  } else if (params.get("purchase") === "cancelled") {
    clean();
    showToast("Checkout cancelled. You weren't charged.");
  } else if (params.get("buy")) {
    const pack = params.get("buy");
    clean();
    if (PACKS.some((p) => p.key === pack)) {
      // Wait for sign-in to finish before creating the checkout.
      (window.prospectlyAuth?.ready || Promise.resolve()).then(() => setTimeout(() => checkout(pack), 300));
    } else open();
  }
})();
