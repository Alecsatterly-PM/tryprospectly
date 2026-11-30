// "Message" sheet: a compose window. Pick how to reach them (email or LinkedIn), who it goes
// to (contact details are looked up on demand: charged only when found), write or AI-draft
// the message, then open it in Gmail / Outlook / your email app, or copy it into LinkedIn.
// Prospectly doesn't send messages yet: SENDERS lists the inbox connections that will
// (Gmail first). Until then the sheet says so plainly and lets people ask to be told.
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // Where an email opens today, and the inboxes Prospectly will send from later.
  const MAIL_APPS = {
    gmail: { label: "Gmail", url: (to, su, body) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(su)}&body=${encodeURIComponent(body)}` },
    outlook: { label: "Outlook", url: (to, su, body) => `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(to)}&subject=${encodeURIComponent(su)}&body=${encodeURIComponent(body)}` },
    mailto: { label: "your email app", url: (to, su, body) => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(su)}&body=${encodeURIComponent(body)}` },
  };
  const SENDERS = [{ id: "gmail", label: "Gmail", status: "soon" }];
  const getPref = () => { try { return MAIL_APPS[localStorage.getItem("pl_mailapp")] ? localStorage.getItem("pl_mailapp") : "gmail"; } catch { return "gmail"; } };
  const setPref = (v) => { try { localStorage.setItem("pl_mailapp", v); } catch {} };
  const GMAIL_IC = `<svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true"><path fill="#4caf50" d="M45 16.2l-5 2.75-5 4.75V40h7a3 3 0 0 0 3-3V16.2z"/><path fill="#1e88e5" d="M3 16.2l3.6 1.7L13 23.7V40H6a3 3 0 0 1-3-3V16.2z"/><path fill="#e53935" d="M35 11.2L24 19.45 13 11.2 12 17l1 6.7 11 8.25 11-8.25 1-6.7z"/><path fill="#c62828" d="M3 12.3v3.9l10 7.5V11.2L9.9 8.87A4.27 4.27 0 0 0 3 12.3z"/><path fill="#fbc02d" d="M45 12.3v3.9l-10 7.5V11.2l3.1-2.33A4.27 4.27 0 0 1 45 12.3z"/></svg>`;

  const wrap = document.createElement("div");
  wrap.className = "ro-wrap hidden";
  wrap.innerHTML = `
    <div class="ro-scrim" data-close></div>
    <div class="ro-sheet ro-compose" role="dialog" aria-modal="true" aria-labelledby="roTitle">
      <button type="button" class="ro-x" data-close aria-label="Close">×</button>
      <button type="button" class="ro-expand" id="roExpand" aria-pressed="false" aria-label="Expand" title="Expand">
        <svg class="i-max" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        <svg class="i-min" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>
      </button>
      <header class="ro-hd">
        <span class="ro-av" id="roAv" aria-hidden="true"></span>
        <div class="ro-hd-t"><h2 id="roTitle">Message</h2><p class="muted ro-sub" id="roSub"></p></div>
      </header>

      <div class="ro-card">
        <div class="ro-line">
          <span class="ro-k">Via</span>
          <div class="ro-via" id="roChannel" role="radiogroup" aria-label="Send via">
            <button type="button" data-v="email" role="radio"><span aria-hidden="true">✉</span> Email</button>
            <button type="button" data-v="linkedin" role="radio"><span class="ro-li" aria-hidden="true">in</span> LinkedIn</button>
          </div>
        </div>
        <div class="ro-line ro-to"><span class="ro-k">To</span><div class="ro-v" id="roTo"></div></div>
        <div class="ro-line" id="roSubjLine"><label class="ro-k" for="roSubject">Subject</label><input id="roSubject" class="ro-bare" type="text" placeholder="Add a subject" autocomplete="off" /><button type="button" class="ro-subj-ai" id="roSubjAI" title="Write a subject from your message"><span aria-hidden="true">✦</span> Suggest</button></div>
        <textarea id="roBody" class="ro-bare ro-body" rows="8" aria-label="Message"></textarea>
        <div class="ro-tools">
          <button type="button" class="ro-ai" id="roDraft"><span aria-hidden="true">✦</span> <span class="ro-ai-l">Write with AI</span></button>
          <span class="ro-grow"></span>
          <span class="muted sm ro-count" id="roCount"></span>
        </div>
      </div>
      <p class="muted sm ro-status" id="roStatus" aria-live="polite"></p>

      <div class="ro-foot">
        <p class="muted sm ro-how" id="roHow"></p>
        <div class="ro-foot-btns">
          <button type="button" class="btn-secondary" id="roCopy">Copy</button>
          <div class="ro-split" id="roSplit">
            <a class="btn-primary ro-send" id="roSend" target="_blank" rel="noopener">Open in Gmail</a>
            <button type="button" class="btn-primary ro-caret" id="roApp" aria-haspopup="menu" aria-expanded="false" aria-label="Choose where to open the email">▾</button>
            <div class="ro-menu hidden" id="roMenu" role="menu"></div>
          </div>
        </div>
      </div>
      <div class="ro-sent hidden" id="roSent"></div>

      <div class="ro-soon" id="roSoon">
        <span class="ro-soon-ic">${GMAIL_IC}</span>
        <div class="ro-soon-t"><span><b>Send from Prospectly with Gmail</b> <span class="ro-badge">Coming soon</span></span><span class="muted sm">Messages will go out from your own inbox, and replies will show up on the job.</span></div>
        <button type="button" class="btn-secondary ro-notify" id="roNotify">Notify me</button>
      </div>

      <details class="ro-more" id="roMore"><summary>More ways to reach <span id="roFirst2">them</span></summary><div id="roMoreV"></div></details>
      <p class="ro-style-note"><span>✦ AI drafts learn from messages you write yourself.</span> <button type="button" class="text-btn" data-style>Your writing style</button></p>
    </div>`;
  document.body.appendChild(wrap);
  const $ = (s) => wrap.querySelector(s);

  // LinkedIn has no link that opens a message to someone by their profile URL, and only
  // connections can be messaged for free, so the note goes in through Connect > Add a note.
  const LI_STEPS = `We copy your message and open their profile. There, click <b>Connect</b> → <b>Add a note</b> and paste. Already connected? Click <b>Message</b> and paste.`;

  // Bigger composer, remembered per browser.
  const setWide = (on) => {
    $(".ro-compose").classList.toggle("ro-wide", on);
    $("#roExpand").setAttribute("aria-pressed", String(on));
    $("#roExpand").setAttribute("aria-label", on ? "Make smaller" : "Expand");
    $("#roExpand").title = on ? "Make smaller" : "Expand";
    try { localStorage.setItem("pl_ro_wide", on ? "1" : ""); } catch {}
  };
  $("#roExpand").addEventListener("click", () => setWide(!$(".ro-compose").classList.contains("ro-wide")));
  try { if (localStorage.getItem("pl_ro_wide")) setWide(true); } catch {}

  let cur = null; // { candidateId, projectId, name, linkedin, contact }
  let aiSubject = ""; // the subject from the last AI draft (kept when drafting for LinkedIn)
  let aiDraft = ""; // the last AI draft, to tell the recruiter's own writing from it
  let channel = "email";
  let toEmail = "";

  const post = async (body) => {
    const r = await fetch("/api/me/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong."), { status: r.status });
    return d;
  };

  let prices = { email: 1, phone: 3 };
  post({ action: "prices" }).then((d) => { if (d.prices) prices = d.prices; if (cur) render(); }).catch(() => {});
  const cr = (n) => `${n} credit${n === 1 ? "" : "s"}`;
  const first = () => String(cur?.name || "them").split(/\s+/)[0];
  const copyBtn = (v) => `<button type="button" class="text-btn" data-copy="${esc(v)}">Copy</button>`;

  // The To line: their personal email, a way to find it, or their LinkedIn profile.
  function renderTo() {
    const c = cur.contact || {};
    const personal = c.personalEmails || [];
    const work = c.workEmails || cur.workEmails || [];
    if (channel === "linkedin") {
      $("#roTo").innerHTML = cur.linkedin
        ? `<a class="ro-chip" href="${esc(cur.linkedin)}" target="_blank" rel="noopener"><span class="ro-li" aria-hidden="true">in</span>${esc(cur.name || "LinkedIn profile")} ↗</a>`
        : `<span class="muted">No LinkedIn profile on record. Try email instead.</span>`;
      return;
    }
    if (personal.length) {
      if (!personal.includes(toEmail)) toEmail = personal[0];
      $("#roTo").innerHTML = personal.length > 1
        ? `<select class="ro-bare ro-to-sel" id="roToSel" aria-label="Email address">${personal.map((e) => `<option ${e === toEmail ? "selected" : ""}>${esc(e)}</option>`).join("")}</select>${copyBtn(toEmail)}`
        : `<span class="ro-chip">${esc(toEmail)}</span>${copyBtn(toEmail)}`;
      return;
    }
    toEmail = "";
    let html;
    if (cur.busy === "email") html = `<span class="ro-find-busy"><span class="ro-spin" aria-hidden="true"></span>${esc(cur.busyMsg || "Looking for a personal email…")}</span>`;
    else if (c.notFound?.email) html = `<span class="muted">No personal email on record.</span>${cur.linkedin ? ` <button type="button" class="text-btn" data-channel="linkedin">Message on LinkedIn</button>` : ""}`;
    else html = `<button type="button" class="ro-find" data-find="email">Find personal email <span>${cr(prices.email)}</span></button><span class="muted sm">Only charged if we find one.</span>`;
    if (work.length) html += `<span class="muted sm ro-work-note" title="Their current employer's inbox. Most people prefer not to be recruited there.">Work email on file (${esc(work[0])}), not recommended.</span>`;
    $("#roTo").innerHTML = html;
  }

  // More ways to reach them: mobile number (on demand) and the other channel's details.
  function renderMore() {
    const c = cur.contact || {};
    const phones = c.phones || [];
    const rows = [];
    for (const p of phones) rows.push(`<div class="ro-c"><span class="ro-c-ic">☎</span><a href="tel:${esc(p.replace(/[^\d+]/g, ""))}">${esc(p)}</a><span class="ro-tag">Mobile</span>${copyBtn(p)}</div>`);
    if (!phones.length) {
      if (cur.busy === "phone") rows.push(`<div class="ro-c"><span class="ro-c-ic">☎</span><span class="ro-find-busy"><span class="ro-spin" aria-hidden="true"></span>${esc(cur.busyMsg || "Looking for a mobile number…")}</span></div>`);
      else if (c.notFound?.phone) rows.push(`<div class="ro-c"><span class="ro-c-ic">☎</span><span class="muted">No mobile number on record.</span></div>`);
      else rows.push(`<div class="ro-c"><span class="ro-c-ic">☎</span><span>Mobile number</span><button type="button" class="ro-find" data-find="phone">Find <span>${cr(prices.phone)}</span></button></div>`);
    }
    if (channel === "email" && cur.linkedin) rows.push(`<div class="ro-c"><span class="ro-c-ic li">in</span><a href="${esc(cur.linkedin)}" target="_blank" rel="noopener">LinkedIn profile ↗</a></div>`);
    if (channel === "linkedin") for (const e of c.personalEmails || []) rows.push(`<div class="ro-c"><span class="ro-c-ic">✉</span><a href="mailto:${esc(e)}">${esc(e)}</a><span class="ro-tag">Personal</span>${copyBtn(e)}</div>`);
    $("#roMoreV").innerHTML = rows.join("") + (cur.contactMsg ? `<p class="ro-note">${esc(cur.contactMsg)}</p>` : "");
    if (phones.length && !$("#roMore").dataset.touched) $("#roMore").open = true;
  }

  function render() {
    for (const b of wrap.querySelectorAll("#roChannel button")) { const on = b.dataset.v === channel; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); }
    $("#roSubjLine").classList.toggle("hidden", channel === "linkedin");
    $("#roBody").placeholder = channel === "linkedin"
      ? `Write a short note to ${first()}, or let Prospectly draft one from the job and their background.`
      : `Write to ${first()}, or let Prospectly draft a first email from the job and their background.`;
    $("#roSoon").classList.toggle("hidden", channel === "linkedin");
    renderTo();
    renderMore();
    updateSend();
  }

  function updateSend() {
    const send = $("#roSend"), body = $("#roBody").value;
    const n = body.trim().length;
    if (channel === "linkedin") {
      $("#roCount").textContent = n ? `${n} characters${n > 300 ? " · over 300 won't fit a connection note" : ""}` : "";
      $("#roCount").classList.toggle("warn", n > 300);
      send.textContent = "Copy & open LinkedIn";
      send.href = cur.linkedin || "#";
      send.classList.toggle("disabled", !cur.linkedin);
      $("#roApp").classList.add("hidden");
      $("#roSplit").classList.remove("has-caret");
      $("#roHow").innerHTML = cur.linkedin ? LI_STEPS : "";
    } else {
      const words = (body.match(/\S+/g) || []).length;
      $("#roCount").textContent = words ? `${words} word${words === 1 ? "" : "s"}` : "";
      $("#roCount").classList.remove("warn");
      const app = getPref();
      send.textContent = `Open in ${app === "mailto" ? "email app" : MAIL_APPS[app].label}`;
      send.href = MAIL_APPS[app].url(toEmail, $("#roSubject").value, body);
      send.target = app === "mailto" ? "_self" : "_blank";
      send.classList.remove("disabled");
      $("#roApp").classList.remove("hidden");
      $("#roSplit").classList.add("has-caret");
      $("#roHow").textContent = toEmail ? `Opens a ready-to-send draft in ${MAIL_APPS[app].label}. You hit send there.` : "No address yet: you can still open the draft and add one.";
    }
    $("#roMenu").innerHTML = Object.entries(MAIL_APPS).map(([k, a]) => `<button type="button" role="menuitemradio" aria-checked="${k === getPref()}" data-app="${k}">${k === getPref() ? "✓ " : ""}Open in ${k === "mailto" ? "default email app" : a.label}</button>`).join("");
  }

  async function getContact(field) {
    const mine = cur;
    cur.busy = field; cur.busyMsg = ""; cur.contactMsg = "";
    render();
    try {
      let d = await post({ action: "contact", candidateId: cur.candidateId, want: [field] });
      // Some sources take up to a minute; keep asking while the sheet stays open on this person.
      const until = Date.now() + 3 * 60e3;
      while (d.pending && cur === mine && Date.now() < until) {
        cur.busyMsg = d.message || "Checking more sources…";
        render();
        await new Promise((r) => setTimeout(r, 5000));
        if (cur !== mine || wrap.classList.contains("hidden")) return;
        d = await post({ action: "contact", candidateId: cur.candidateId, want: [field] });
      }
      if (cur !== mine) return;
      cur.busy = null;
      if (d.pending) { cur.contactMsg = "Still searching. Check back in a minute. You're only charged for what we find."; render(); return; }
      if (d.contact) cur.contact = { ...(cur.contact || {}), ...d.contact };
      cur.workEmails = d.contact?.workEmails || [];
      const parts = [];
      if (d.charged) parts.push(`${cr(d.charged)} used.${d.balance != null ? ` ${d.balance} left.` : ""}`);
      if (d.message) parts.push(d.message);
      cur.contactMsg = parts.join(" ");
      if (field === "email") $("#roStatus").textContent = cur.contactMsg;
      if (d.balance != null) document.dispatchEvent(new CustomEvent("credits-changed", { detail: { balance: d.balance } }));
      render();
    } catch (e) {
      if (cur !== mine) return;
      cur.busy = null;
      cur.contactMsg = e.message;
      $("#roStatus").textContent = e.message;
      render();
      if (e.status === 402) window.openBuyCredits?.();
    }
  }

  async function draft() {
    const btn = $("#roDraft");
    btn.disabled = true; btn.querySelector(".ro-ai-l").textContent = "Writing…";
    $("#roStatus").textContent = "";
    try {
      const me = window.__USER?.profile || {};
      const d = await post({ action: "draft", candidateId: cur.candidateId, projectId: cur.projectId, channel, recruiter: { name: me.full_name || "", company: me.company || "" } });
      aiSubject = d.subject || "";
      if (channel === "email" || !$("#roSubject").value.trim()) $("#roSubject").value = aiSubject;
      $("#roBody").value = d.body || "";
      aiDraft = d.body || "";
      $("#roStatus").textContent = "Drafted from the job and their background. Make it yours before sending.";
      updateSend();
    } catch (e) {
      $("#roStatus").textContent = e.message;
    } finally {
      btn.disabled = false; btn.querySelector(".ro-ai-l").textContent = $("#roBody").value.trim() ? "Rewrite with AI" : "Write with AI";
    }
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
  const messageText = () => (channel === "email" && $("#roSubject").value ? `Subject: ${$("#roSubject").value}\n\n` : "") + $("#roBody").value;

  const closeMenu = () => { $("#roMenu").classList.add("hidden"); $("#roApp").setAttribute("aria-expanded", "false"); };
  wrap.addEventListener("click", async (e) => {
    if (e.target.closest("[data-close]")) return close();
    if (!e.target.closest("#roSplit")) closeMenu();
    const cp = e.target.closest("[data-copy]");
    if (cp) { await copy(cp.dataset.copy); cp.textContent = "Copied"; setTimeout(() => (cp.textContent = "Copy"), 1500); return; }
    const f = e.target.closest("[data-find]");
    if (f) return getContact(f.dataset.find);
    if (e.target.closest("[data-style]")) return window.openWritingStyle?.();
    const ch = e.target.closest("#roChannel button, [data-channel]");
    if (ch) { channel = ch.dataset.v || ch.dataset.channel; render(); return; }
    if (e.target.closest("#roApp")) { const m = $("#roMenu"); m.classList.toggle("hidden"); $("#roApp").setAttribute("aria-expanded", String(!m.classList.contains("hidden"))); return; }
    const app = e.target.closest("[data-app]");
    if (app) { setPref(app.dataset.app); closeMenu(); updateSend(); return; }
    if (e.target.closest("#roNotify")) {
      const b = $("#roNotify");
      b.disabled = true;
      try { await post({ action: "notify", sender: SENDERS[0].id }); b.textContent = "We'll let you know"; b.classList.add("done"); }
      catch { b.disabled = false; $("#roStatus").textContent = "Couldn't save that. Try again."; }
    }
  });
  $("#roMore").addEventListener("toggle", () => { $("#roMore").dataset.touched = "1"; });
  wrap.addEventListener("change", (e) => { if (e.target.id === "roToSel") { toEmail = e.target.value; updateSend(); renderTo(); } });
  $("#roDraft").addEventListener("click", draft);
  // Subject only: written from whatever is in the message box now.
  $("#roSubjAI").addEventListener("click", async () => {
    const btn = $("#roSubjAI");
    btn.disabled = true; btn.lastChild.textContent = " Writing…";
    try {
      const d = await post({ action: "subject", candidateId: cur.candidateId, projectId: cur.projectId, body: $("#roBody").value });
      if (d.subject) { $("#roSubject").value = d.subject; updateSend(); }
    } catch (e) { $("#roStatus").textContent = e.message; }
    finally { btn.disabled = false; btn.lastChild.textContent = " Suggest"; }
  });
  // A message the recruiter wrote (or rewrote) themselves teaches the AI their style.
  const words = (t) => new Set(String(t).toLowerCase().match(/[a-z']+/g) || []);
  function similarity(a, b) {
    const A = words(a), B = words(b);
    if (!A.size || !B.size) return 0;
    let both = 0;
    for (const w of A) if (B.has(w)) both++;
    return both / (A.size + B.size - both);
  }
  function learnFromMessage() {
    const body = $("#roBody").value.trim();
    if (body.length < 40) return;
    if (aiDraft && similarity(body, aiDraft) >= 0.8) return; // mostly the AI's own words
    const subject = channel === "email" ? $("#roSubject").value : "";
    post({ action: "sample", channel, subject, body }).catch(() => {});
  }
  // After a copy or "open in…", ask; never assume it was sent.
  const sentPrompt = () => `<span>Sent it? Mark ${esc(first())} as contacted to keep this job's pipeline up to date.</span><button type="button" class="btn-secondary" id="roMarkSent">Mark as contacted</button>`;
  const askSent = () => { if (cur?.projectId) $("#roSent").classList.remove("hidden"); };
  $("#roCopy").addEventListener("click", async () => {
    learnFromMessage();
    const ok = await copy(messageText());
    $("#roStatus").textContent = ok ? "Message copied." : "Couldn't copy; select the text and copy it.";
    if (ok) askSent();
  });
  $("#roSend").addEventListener("click", async (e) => {
    if ($("#roSend").classList.contains("disabled")) { e.preventDefault(); return; }
    learnFromMessage();
    if (channel === "linkedin") { await copy($("#roBody").value); $("#roStatus").textContent = "Message copied. On their profile, click Connect, then Add a note, and paste. Already connected? Click Message and paste."; }
    askSent();
  });
  wrap.addEventListener("click", (e) => {
    if (!e.target.closest("#roMarkSent") || !cur) return;
    document.dispatchEvent(new CustomEvent("outreach-sent", { detail: { candidateId: cur.candidateId, projectId: cur.projectId } }));
    $("#roSent").innerHTML = `<span>✓ Marked as contacted.</span>`;
  });
  for (const id of ["#roSubject", "#roBody"]) $(id).addEventListener("input", updateSend);
  document.addEventListener("keydown", (e) => {
    if (wrap.classList.contains("hidden")) return;
    if (e.key === "Escape") { if (!$("#roMenu").classList.contains("hidden")) closeMenu(); else close(); }
  });

  function close() { wrap.classList.add("hidden"); closeMenu(); document.body.classList.remove("ro-locked"); }

  // opts: { candidateId, projectId, name, title, company, linkedin, contact }
  window.openReachOut = (opts) => {
    cur = { ...opts, contactMsg: "", busy: null };
    toEmail = "";
    channel = (opts.contact?.personalEmails || []).length || !opts.linkedin ? "email" : "linkedin";
    const parts = String(opts.name || "").trim().split(/\s+/).filter(Boolean);
    $("#roAv").textContent = ((parts[0]?.[0] || "") + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase() || "?";
    $("#roTitle").textContent = `Message ${first()}`;
    $("#roFirst2").textContent = first();
    $("#roSub").textContent = [opts.name, [opts.title, opts.company].filter(Boolean).join(" at ")].filter(Boolean).join(" · ");
    $("#roSubject").value = ""; $("#roBody").value = ""; $("#roStatus").textContent = ""; aiDraft = ""; aiSubject = "";
    $("#roDraft").querySelector(".ro-ai-l").textContent = "Write with AI";
    $("#roMore").open = false; delete $("#roMore").dataset.touched;
    $("#roSent").classList.add("hidden");
    $("#roSent").innerHTML = sentPrompt();
    const nb = $("#roNotify"); nb.disabled = false; nb.textContent = "Notify me"; nb.classList.remove("done");
    render();
    wrap.classList.remove("hidden");
    document.body.classList.add("ro-locked");
  };

  // ---- Writing style page (from the menu or the Reach out sheet) ----------------------------
  const sw = document.createElement("div");
  sw.className = "ro-wrap ws-wrap hidden";
  sw.innerHTML = `
    <div class="ro-scrim" data-wclose></div>
    <div class="ro-sheet ws-sheet" role="dialog" aria-modal="true" aria-labelledby="wsTitle">
      <button type="button" class="ro-x" data-wclose aria-label="Close">×</button>
      <h2 id="wsTitle">Your writing style</h2>
      <p class="muted ws-sub">Prospectly learns how you write from outreach messages you write or rewrite yourself, so <b>Draft with AI</b> sounds like you. Edit anything below; the AI follows it.</p>
      <label class="ws-toggle"><input type="checkbox" id="wsLearn" /> <span>Learn from messages I write</span></label>
      <label class="flabel" for="wsGuide">Style guide</label>
      <textarea id="wsGuide" rows="9" placeholder="Nothing learned yet. Write or edit a message in Reach out and copy or send it, and your style shows up here. You can also describe it yourself, for example:&#10;Tone: warm and direct&#10;Length: 3 short paragraphs&#10;Closing: Cheers, Alec"></textarea>
      <div class="ro-actions">
        <button type="button" class="btn-secondary" id="wsForget">Forget my samples</button>
        <span class="ro-grow"></span>
        <button type="button" class="btn-primary" id="wsSave">Save</button>
      </div>
      <p class="muted sm" id="wsStatus" aria-live="polite"></p>
      <details class="ws-samples"><summary id="wsSamplesTitle">Messages it learned from</summary><div id="wsSamples"></div></details>
    </div>`;
  document.body.appendChild(sw);
  const w$ = (s) => sw.querySelector(s);
  const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  function renderStyle(st) {
    w$("#wsLearn").checked = st.learn;
    w$("#wsGuide").value = st.guide || "";
    w$("#wsSamplesTitle").textContent = st.sampleCount ? `Messages it learned from (${st.sampleCount})` : "No messages learned from yet";
    w$("#wsSamples").innerHTML = st.samples.map((x) => `<div class="ws-sample"><span class="muted sm">${esc(x.channel === "linkedin" ? "LinkedIn" : "Email")} · ${esc(fmtDay(x.at))}</span><p>${esc(x.preview)}${x.preview.length >= 220 ? "…" : ""}</p></div>`).join("");
    w$("#wsStatus").textContent = st.updatedAt ? `Updated ${fmtDay(st.updatedAt)}${st.edited ? " · edited by you" : ""}` : "";
  }
  window.openWritingStyle = async () => {
    sw.classList.remove("hidden");
    document.body.classList.add("ro-locked");
    w$("#wsStatus").textContent = "Loading…";
    try { renderStyle(await post({ action: "style" })); } catch (e) { w$("#wsStatus").textContent = e.message; }
  };
  const wclose = () => { sw.classList.add("hidden"); if (wrap.classList.contains("hidden")) document.body.classList.remove("ro-locked"); };
  sw.addEventListener("click", (e) => { if (e.target.closest("[data-wclose]")) wclose(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sw.classList.contains("hidden")) wclose(); });
  w$("#wsSave").addEventListener("click", async () => {
    w$("#wsStatus").textContent = "Saving…";
    try { renderStyle(await post({ action: "style-save", guide: w$("#wsGuide").value, learn: w$("#wsLearn").checked })); w$("#wsStatus").textContent = "Saved. New drafts will follow this."; }
    catch (e) { w$("#wsStatus").textContent = e.message; }
  });
  w$("#wsLearn").addEventListener("change", async () => {
    try { renderStyle(await post({ action: "style-save", learn: w$("#wsLearn").checked })); } catch {}
  });
  w$("#wsForget").addEventListener("click", async () => {
    if (!confirm("Forget the messages Prospectly learned from? Your style guide stays until you edit it.")) return;
    try { renderStyle(await post({ action: "style-save", clearSamples: true })); w$("#wsStatus").textContent = "Samples cleared."; } catch (e) { w$("#wsStatus").textContent = e.message; }
  });
  document.addEventListener("click", (e) => { if (e.target.closest("#styleBtn")) { e.preventDefault(); window.openWritingStyle(); } });
})();
