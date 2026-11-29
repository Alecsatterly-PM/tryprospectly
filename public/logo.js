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

  // A company's website from its name (for the hiring company, when we only have a name).
  // Prefers the result whose domain matches a hint such as the careers-board slug
  // ("mercury" -> mercury.com); remembered in this browser.
  let ready;
  const cfg = new Promise((r) => { ready = r; });
  window.findCompanyDomain = async (name, hint = "") => {
    const key = `prospectly:dom:${String(name).toLowerCase()}`;
    try { const hit = localStorage.getItem(key); if (hit !== null) return hit || null; } catch {}
    const id = await cfg;
    if (!id || !name) return null;
    let found = null;
    try {
      const res = await fetch(`https://api.brandfetch.io/v2/search/${encodeURIComponent(name)}?c=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(5000) });
      const list = res.ok ? await res.json() : [];
      const slug = String(hint || name).toLowerCase().replace(/[^a-z0-9]/g, "");
      const byHint = list.find((b) => String(b.domain || "").toLowerCase().split(".")[0].replace(/[^a-z0-9]/g, "") === slug);
      found = (byHint || list[0])?.domain || null;
    } catch { return null; }
    try { localStorage.setItem(key, found || ""); } catch {}
    return found;
  };

  (window.__configP || fetch("/api/config").then((r) => r.json())).then((c) => {
    clientId = c?.logos?.brandfetch || null;
    ready(clientId);
    if (!clientId) return;
    hydrate(document);
    new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) hydrate(n.matches?.(".co-logo") ? n.parentNode : n); })
      .observe(document.body, { childList: true, subtree: true });
  }).catch(() => ready(null));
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

// License from the federal provider (NPI) registry: a compact badge and a profile section.
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const SHORT = [[/^registered nurse/i, "RN"], [/^nurse practitioner/i, "NP"], [/^physician assistant/i, "PA"], [/^licensed practical nurse/i, "LPN"],
    [/^licensed vocational nurse/i, "LVN"], [/nurse anesthetist/i, "CRNA"], [/^pharmacist/i, "Pharmacist"], [/^physical therapist/i, "PT"]];
  const shortOf = (lic) => {
    for (const [re, s] of SHORT) if (re.test(lic.specialty || "")) return s;
    return (lic.credential || "").split(/[,\s]+/)[0] || (lic.specialty || "clinician").split(",")[0];
  };
  const states = (lic) => [...new Set((lic.licenses || []).map((l) => l.state).filter(Boolean))];
  window.licenseBadge = (lic) => {
    if (!lic) return "";
    const st = states(lic);
    const tip = lic.source === "tx-bon"
      ? `Texas Board of Nursing: ${lic.status || "current"} ${lic.credential || "RN"} license${lic.expires ? `, expires ${lic.expires.slice(0, 7)}` : ""}. Tap to verify on the board's site.`
      : `Federal provider registry: ${lic.specialty || "clinician"}${st.length ? `, licensed in ${st.join(", ")}` : ""}. Tap to view the NPI record.`;
    return `<a class="lic-badge" href="${esc(lic.url)}" target="_blank" rel="noopener" title="${esc(tip)}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>Licensed ${esc(shortOf(lic))}${st.length ? ` · ${esc(st.slice(0, 2).join(", "))}` : ""}</a>`;
  };
  window.licenseBlock = (lic) => {
    if (!lic) return "";
    const pr = lic.practice || {};
    const tx = lic.source === "tx-bon";
    const row = (k, v) => (v ? `<div class="lic-row"><span>${esc(k)}</span><b>${v}</b></div>` : "");
    const mon = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" }) : "");
    const where = pr.address || pr.city ? [pr.address, [pr.city, [pr.state, pr.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ") : "";
    return `<div class="lic-block">
      ${row("License", `${esc(lic.specialty || "—")}${lic.credential ? ` <span class="muted">(${esc(lic.credential)})</span>` : ""}`)}
      ${(lic.licenses || []).map((l) => row(`${l.state} license`, `#${esc(l.number)}${l.specialty && l.specialty !== lic.specialty && l.specialty !== lic.credential ? ` <span class="muted">${esc(l.specialty)}</span>` : ""}`)).join("")}
      ${tx ? row("Status", `<span class="lic-ok">${esc(lic.status || "Current")}</span>${lic.expires ? ` <span class="muted">· expires ${esc(mon(lic.expires))}</span>` : ""}`) : ""}
      ${tx ? row("Board action", lic.board_action ? `<span class="lic-warn">On record</span>` : "None") : ""}
      ${tx && pr.specialty ? row("Specialty", esc(pr.specialty)) : ""}
      ${tx && pr.setting ? row("Setting", esc(pr.setting)) : ""}
      ${pr.site ? row(tx ? "Employer" : "Practice site", `${esc(pr.site)} <span class="muted">(${tx ? "as reported to the board" : "registered at their practice address"})</span>`) : ""}
      ${where ? row("Address", `${esc(where)}${pr.phone ? ` · <a href="tel:${esc(pr.phone)}">${esc(pr.phone)}</a>` : ""}`) : ""}
      ${tx && pr.county ? row("Lives in", `${esc(pr.county)} County, TX`) : ""}
      ${lic.npi ? row("NPI", `<a href="${esc(lic.url)}" target="_blank" rel="noopener">${esc(lic.npi)} ↗</a>${lic.since ? ` <span class="muted">since ${esc(lic.since.slice(0, 4))}</span>` : ""}`) : ""}
      <p class="muted sm lic-note">${tx
        ? `From the Texas Board of Nursing's open data. <a href="${esc(lic.url)}" target="_blank" rel="noopener">Verify on the board's site ↗</a> before an offer.`
        : "From the federal NPI registry. Confirm the license is current with the state board before an offer."}</p>
    </div>`;
  };
})();
