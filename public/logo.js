// Company and school logos from Brandfetch (hotlinked, as their terms require).
// window.coLogo(name, domain, cls) returns a small square that shows the company's initials
// and swaps in the real logo once it loads. Without a Brandfetch client ID, or when they have
// no logo for that domain, the initials simply stay.
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const initials = (name) => String(name || "").replace(/\b(inc|llc|ltd|corp|co|the)\b\.?/gi, "").trim().split(/[\s&,.-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "·";
  const hue = (s) => [...String(s || "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const okDomain = (d) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(d || ""));
  let clientId = null;

  window.coLogo = (name, domain, cls = "") => {
    if (!name && !domain) return "";
    return `<span class="co-logo ${esc(cls)}" style="--h:${hue(name || domain)}" ${okDomain(domain) ? `data-domain="${esc(String(domain).toLowerCase())}"` : ""} aria-hidden="true"><i>${esc(initials(name || domain))}</i></span>`;
  };

  function hydrate(root) {
    if (!clientId) return;
    for (const el of root.querySelectorAll?.(".co-logo[data-domain]:not([data-l])") || []) {
      el.dataset.l = "1";
      const img = new Image();
      img.alt = "";
      img.decoding = "async";
      // Small inline marks stay hidden until their logo arrives, and hidden lazy images never
      // load, so those load right away; the larger ones (work history, job cards) load lazily.
      img.loading = el.classList.contains("md") ? "lazy" : "eager";
      img.referrerPolicy = "strict-origin-when-cross-origin";
      img.onload = () => { if (img.naturalWidth > 1) el.classList.add("has-img"); else img.remove(); };
      img.onerror = () => img.remove();
      img.src = `https://cdn.brandfetch.io/domain/${encodeURIComponent(el.dataset.domain)}/w/96/h/96/fallback/404/icon?c=${encodeURIComponent(clientId)}`;
      el.appendChild(img);
    }
  }

  fetch("/api/config").then((r) => r.json()).then((c) => {
    clientId = c?.logos?.brandfetch || null;
    if (!clientId) return;
    hydrate(document);
    new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) hydrate(n.matches?.(".co-logo") ? n.parentNode : n); })
      .observe(document.body, { childList: true, subtree: true });
  }).catch(() => {});
})();

// A company or school name that links out when we know where to: its LinkedIn page first
// (size, people, posts), else its website. Plain text when we have neither.
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  window.orgLink = (name, linkedin, domain, strong = false) => {
    if (!name) return "";
    const text = strong ? `<strong>${esc(name)}</strong>` : esc(name);
    const href = linkedin || (domain ? `https://${domain}` : null);
    if (!href) return text;
    const where = linkedin ? "on LinkedIn" : "website";
    return `<a class="org-link" href="${esc(href)}" target="_blank" rel="noopener" title="${esc(`${name} ${where}`)}">${text}</a>`;
  };
})();

// Rich candidate visuals: initials avatar with the current company's logo as a badge, and a
// "Previously" strip of earlier employers' logos (names on hover).
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  window.candAvatar = (name, company, domain, cls = "") =>
    `<span class="cand-av ${esc(cls)}" aria-hidden="true"><span class="cand-av-i">${esc(initials(name))}</span>${company ? `<span class="cand-av-co">${window.coLogo(company, domain, "badge")}</span>` : ""}</span>`;
  // path: [{ c: company, d: domain }]
  window.careerStrip = (path) => {
    const list = (path || []).filter((x) => x && x.c);
    if (!list.length) return "";
    return `<span class="cand-path" title="Previously: ${esc(list.map((x) => x.c).join(", "))}"><span class="cand-path-l">Previously</span>${list.map((x) => `<span class="cand-path-i" title="${esc(x.c)}">${window.coLogo(x.c, x.d, "pth")}</span>`).join("")}</span>`;
  };
})();
