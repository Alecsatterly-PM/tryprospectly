// Typeahead suggestions and spelling fixes for the search form.
// Title and location suggest whole values; skills fields suggest the item being typed
// in a comma-separated list. Spelling is checked when a field loses focus and after a
// job is prefilled, and shown as "Did you mean …?" fixes the recruiter can accept.
(() => {
  const form = document.getElementById("jobForm");
  const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmtCount = (n) => (n == null ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
  const cache = new Map();

  // ---- Typeahead -------------------------------------------------------------------
  function attach(el, field, { multi = false } = {}) {
    const host = el.closest(".field") || el.parentElement;
    host.classList.add("ta-host");
    const list = document.createElement("div");
    list.className = "ta-list hidden";
    list.setAttribute("role", "listbox");
    el.setAttribute("aria-autocomplete", "list");
    el.setAttribute("autocomplete", "off");
    el.insertAdjacentElement("afterend", list);

    let items = [];
    let active = -1;
    let timer = null;
    let ctrl = null;

    // For skill lists, the item being typed is the text between the commas around the caret.
    const token = () => {
      if (!multi) return { text: el.value, start: 0, end: el.value.length };
      const v = el.value;
      const caret = el.selectionStart ?? v.length;
      const start = v.lastIndexOf(",", caret - 1) + 1;
      const nextComma = v.indexOf(",", caret);
      const end = nextComma === -1 ? v.length : nextComma;
      return { text: v.slice(start, end).trim(), start, end };
    };

    const group = el.closest(".group");
    const close = () => {
      list.classList.add("hidden"); active = -1; el.setAttribute("aria-expanded", "false");
      group?.classList.remove("ta-open");
    };
    const render = () => {
      // Only for the field being typed in (a programmatic change elsewhere shouldn't pop a list).
      if (!items.length || document.activeElement !== el) return close();
      group?.classList.add("ta-open");
      list.innerHTML = items.map((it, i) => `
        <div class="ta-item ${i === active ? "on" : ""}" role="option" data-i="${i}">
          <span>${escHtml(it.name)}</span>${it.count ? `<span class="ta-count">${fmtCount(it.count)} profiles</span>` : ""}
        </div>`).join("");
      list.classList.remove("hidden");
      el.setAttribute("aria-expanded", "true");
    };

    async function fetchFor(text) {
      const key = `${field}:${text.toLowerCase()}`;
      if (cache.has(key)) return cache.get(key);
      ctrl?.abort();
      ctrl = new AbortController();
      const res = await fetch(`/api/suggest?field=${field}&q=${encodeURIComponent(text)}`, { signal: ctrl.signal });
      const data = await res.json();
      cache.set(key, data.items || []);
      return data.items || [];
    }

    el.addEventListener("input", () => {
      clearTimeout(timer);
      const { text } = token();
      if (text.length < 2) return close();
      timer = setTimeout(async () => {
        try {
          const found = await fetchFor(text);
          if (token().text !== text) return; // typing moved on
          // Don't suggest exactly what's already there.
          items = found.filter((it) => it.name.toLowerCase() !== text.toLowerCase());
          active = -1;
          render();
        } catch (e) { if (e.name !== "AbortError") close(); }
      }, 300); // a typing pause, to stay well inside the shared 60-a-minute lookup limit
    });

    function choose(i) {
      const it = items[i];
      if (!it) return;
      if (multi) {
        const { start, end } = token();
        const before = el.value.slice(0, start).replace(/\s*$/, "");
        const after = el.value.slice(end).replace(/^\s*,?\s*/, "");
        const head = before ? `${before} ` : "";
        el.value = `${head}${it.name}, ${after}`.replace(/,\s*$/, after ? "" : ", ");
        const caret = (head + it.name + ", ").length;
        el.setSelectionRange(caret, caret);
      } else {
        el.value = it.name;
      }
      close();
      el.dispatchEvent(new Event("input", { bubbles: true }));
      close(); // the input event above may reopen; keep it closed until the next keystroke
      clearTimeout(timer);
      clearFixes(field === "skill" ? el.name : el.name);
      el.dispatchEvent(new CustomEvent("ta-pick", { detail: it.name }));
    }

    el.addEventListener("keydown", (e) => {
      if (list.classList.contains("hidden")) return;
      if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % items.length; render(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); active = (active - 1 + items.length) % items.length; render(); }
      else if ((e.key === "Enter" || e.key === "Tab") && active >= 0) { e.preventDefault(); choose(active); }
      // Enter with the list open but nothing highlighted closes the list; it never starts a search.
      else if (e.key === "Enter") { e.preventDefault(); close(); }
      else if (e.key === "Escape") { close(); }
    });
    // mousedown (not click) so the input doesn't blur before the choice registers.
    list.addEventListener("mousedown", (e) => {
      const row = e.target.closest(".ta-item");
      if (row) { e.preventDefault(); choose(Number(row.dataset.i)); }
    });
    el.addEventListener("blur", () => setTimeout(close, 120));
  }

  // ---- Spelling fixes --------------------------------------------------------------------
  const CHECKED = ["location", "mustHaves", "niceToHaves"]; // the title has its own check below
  let checkTimer = null;
  let lastChecked = "";
  const dismissed = new Set();

  const fixBox = (name) => {
    const el = form.elements[name];
    const host = el.closest(".field");
    let box = host.querySelector(".fixes");
    if (!box) {
      box = document.createElement("div");
      box.className = "fixes";
      host.appendChild(box);
    }
    return box;
  };
  function clearFixes(name) { if (name) fixBox(name).innerHTML = ""; }

  function scheduleCheck(delay = 700) {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(runCheck, delay);
  }

  async function runCheck() {
    const values = Object.fromEntries(CHECKED.map((k) => [k, form.elements[k].value]));
    const snapshot = JSON.stringify(values);
    if (snapshot === lastChecked || !Object.values(values).some((v) => v.trim())) return;
    lastChecked = snapshot;
    let data;
    try {
      const res = await fetch("/api/check-terms", { method: "POST", headers: { "Content-Type": "application/json" }, body: snapshot });
      data = await res.json();
    } catch { return; }
    if (JSON.stringify(Object.fromEntries(CHECKED.map((k) => [k, form.elements[k].value]))) !== snapshot) return; // edited meanwhile
    for (const k of CHECKED) clearFixes(k);
    for (const c of data.corrections || []) {
      const id = `${c.field}|${c.original.toLowerCase()}|${c.suggestion.toLowerCase()}`;
      if (dismissed.has(id)) continue;
      const box = fixBox(c.field);
      const chip = document.createElement("div");
      chip.className = "fix";
      chip.innerHTML = `<span>Did you mean <b>${escHtml(c.suggestion)}</b>${c.field.endsWith("Haves") ? ` for “${escHtml(c.original)}”` : ""}?</span>
        <button type="button" class="fix-yes">Fix</button><button type="button" class="fix-no" aria-label="Dismiss">✕</button>`;
      chip.querySelector(".fix-yes").addEventListener("click", () => {
        const el = form.elements[c.field];
        const i = el.value.toLowerCase().indexOf(c.original.toLowerCase());
        if (i >= 0) el.value = el.value.slice(0, i) + c.suggestion + el.value.slice(i + c.original.length);
        chip.remove();
        el.dispatchEvent(new Event("input", { bubbles: true }));
        lastChecked = JSON.stringify(Object.fromEntries(CHECKED.map((k) => [k, form.elements[k].value])));
      });
      chip.querySelector(".fix-no").addEventListener("click", () => { dismissed.add(id); chip.remove(); });
      box.appendChild(chip);
    }
  }

  // ---- Job title check ------------------------------------------------------------------------
  // Made-up client titles match few people. If the title is rare, offer the standard titles
  // candidates use (with how many profiles carry each); tapping one swaps it in.
  const titleEl = form.elements.title;
  const titleHost = titleEl.closest(".field");
  const titleCard = document.createElement("div");
  titleCard.className = "title-check hidden";
  titleHost.appendChild(titleCard);
  let titleState = { checked: "", status: "ok", kept: new Set() };
  let titleTimer = null;
  let titleCtrl = null;

  function hideTitleCard() { titleCard.classList.add("hidden"); titleCard.innerHTML = ""; }

  // Returns a promise that settles once the current title has been checked, so a
  // search can wait for it. A check already running for the same title is reused.
  let titlePending = Promise.resolve();
  function runTitleCheck() {
    const title = titleEl.value.trim();
    if (!title) return Promise.resolve();
    if (title === titleState.checked) return titlePending;
    titlePending = doTitleCheck(title);
    return titlePending;
  }

  async function doTitleCheck(title) {
    titleState.checked = title;
    titleCtrl?.abort();
    titleCtrl = new AbortController();
    titleCard.className = "title-check pending";
    titleCard.innerHTML = `<span class="tc-spin"></span>Checking how candidates title this role…`;
    let r;
    try {
      const res = await fetch("/api/title-check", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: titleCtrl.signal,
        body: JSON.stringify({ title, description: form.elements.description.value, experience: form.elements.experience.value }),
      });
      r = await res.json();
    } catch (e) { if (e.name !== "AbortError") hideTitleCard(); return; }
    if (titleEl.value.trim() !== title) return; // edited meanwhile
    titleState.status = r.status;
    if (r.status !== "rare" || titleState.kept.has(title.toLowerCase())) return hideTitleCard();
    const few = r.count == null ? "Few candidates are likely to use" : r.count ? `Only about ${fmtCount(r.count)} profiles use` : "Almost no candidates use";
    titleCard.className = "title-check";
    titleCard.innerHTML = `
      <div class="tc-head"><b>${few} “${escHtml(title)}”.</b> It may be an internal or client title, so the search would find very few people.</div>
      ${r.suggestions?.length ? `<div class="tc-sub">Candidates usually go by:</div>
      <div class="tc-opts">${r.suggestions.map((sug) => `<button type="button" class="tc-opt" data-t="${escHtml(sug.title)}">
        <span>${escHtml(sug.title)}</span>${sug.count ? `<span class="ta-count">${fmtCount(sug.count)} profiles</span>` : ""}</button>`).join("")}</div>` :
        `<div class="tc-sub">Try the title people in this role put on their profiles.</div>`}
      <button type="button" class="tc-keep">Keep my title</button>`;
  }

  titleCard.addEventListener("click", (e) => {
    const opt = e.target.closest(".tc-opt");
    if (opt) {
      titleEl.value = opt.dataset.t;
      titleState = { ...titleState, checked: opt.dataset.t, status: "ok" };
      hideTitleCard();
      titleEl.dispatchEvent(new Event("input", { bubbles: true }));
      titleState.checked = opt.dataset.t; // the input event resets it; it's a known-good title
      return;
    }
    if (e.target.closest(".tc-keep")) {
      titleState.kept.add(titleEl.value.trim().toLowerCase());
      hideTitleCard();
    }
  });

  const scheduleTitleCheck = (delay) => { clearTimeout(titleTimer); titleTimer = setTimeout(runTitleCheck, delay); };
  titleEl.addEventListener("blur", () => scheduleTitleCheck(300));
  titleEl.addEventListener("input", () => { titleState.checked = ""; titleState.status = "ok"; hideTitleCard(); });

  // Used by app.js before spending credits: returns the warning card if the title is rare
  // and the recruiter hasn't chosen to keep it.
  window.titleNeedsReview = () => {
    const t = titleEl.value.trim().toLowerCase();
    return titleState.status === "rare" && !titleState.kept.has(t) && !titleCard.classList.contains("hidden") ? titleCard : null;
  };
  // Before a search: make sure the title as it is now has been checked (the recruiter may
  // have typed and pressed Enter without leaving the field), then report.
  window.ensureTitleChecked = async () => {
    clearTimeout(titleTimer);
    await runTitleCheck().catch(() => {});
    return window.titleNeedsReview();
  };

  // ---- Wire up ---------------------------------------------------------------------------
  attach(form.elements.title, "title");
  attach(document.getElementById("locEntry") || form.elements.location, "location");
  attach(form.elements.mustHaves, "skill", { multi: true });
  attach(form.elements.niceToHaves, "skill", { multi: true });
  for (const k of CHECKED) {
    form.elements[k].addEventListener("blur", () => scheduleCheck(500));
    form.elements[k].addEventListener("input", () => clearFixes(k));
  }
  // app.js fires this after a Workday pick or a link import fills the form.
  document.addEventListener("job-prefilled", () => { lastChecked = ""; scheduleCheck(50); titleState.checked = ""; scheduleTitleCheck(50); });
  window.assistCheckNow = () => { lastChecked = ""; scheduleCheck(50); };
})();
