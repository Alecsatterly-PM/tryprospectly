// "Reach out" sheet: contact info (looked up on demand, 1 credit only when found) and an
// AI-drafted email or LinkedIn message the recruiter can edit, copy and send.
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const wrap = document.createElement("div");
  wrap.className = "ro-wrap hidden";
  wrap.innerHTML = `
    <div class="ro-scrim" data-close></div>
    <div class="ro-sheet" role="dialog" aria-modal="true" aria-labelledby="roTitle">
      <button type="button" class="ro-x" data-close aria-label="Close">×</button>
      <h2 id="roTitle">Reach out</h2>
      <p class="muted ro-sub" id="roSub"></p>
      <section class="ro-block">
        <h4>Contact</h4>
        <div id="roContact"></div>
      </section>
      <section class="ro-block">
        <div class="ro-msg-head">
          <h4>Message</h4>
          <div class="seg ro-seg" id="roChannel" role="radiogroup" aria-label="Channel">
            <button type="button" data-v="email" role="radio">Email</button>
            <button type="button" data-v="linkedin" role="radio">LinkedIn</button>
          </div>
        </div>
        <input id="roSubject" type="text" placeholder="Subject" aria-label="Subject" />
        <textarea id="roBody" rows="9" placeholder="Write your message, or let Prospectly draft one from the job and their background." aria-label="Message"></textarea>
        <div class="ro-actions">
          <button type="button" class="btn-secondary" id="roDraft">✦ Draft with AI</button>
          <span class="ro-grow"></span>
          <button type="button" class="btn-secondary" id="roCopy">Copy</button>
          <a class="btn-primary ro-send" id="roSend" target="_blank" rel="noopener">Open in email</a>
        </div>
        <p class="muted sm ro-status" id="roStatus" aria-live="polite"></p>
        <div class="ro-sent hidden" id="roSent">
          <span>Sent it? Prospectly doesn't send messages, so mark it yourself to keep track.</span>
          <button type="button" class="btn-secondary" id="roMarkSent">Mark as contacted</button>
        </div>
        <p class="ro-style-note"><span>✦ AI drafts learn from messages you write yourself.</span> <button type="button" class="text-btn" data-style>Your writing style</button></p>
      </section>
    </div>`;
  document.body.appendChild(wrap);
  const $ = (s) => wrap.querySelector(s);

  let cur = null; // { candidateId, projectId, name, linkedin, contact }
  let aiDraft = ""; // the last AI draft, to tell the recruiter's own writing from it
  let channel = "email";

  const post = async (body) => {
    const r = await fetch("/api/me/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong."), { status: r.status });
    return d;
  };

  let prices = { email: 1, phone: 3 };
  post({ action: "prices" }).then((d) => { if (d.prices) prices = d.prices; if (cur) renderContact(); }).catch(() => {});
  const cr = (n) => `${n} credit${n === 1 ? "" : "s"}`;
  let picks = new Set(["email", "phone"]);

  function renderContact() {
    const c = cur.contact || {};
    const unlocked = c.unlocked || {};
    const notFound = c.notFound || {};
    const personal = c.personalEmails || [];
    const phones = c.phones || [];
    const work = c.workEmails || cur.workEmails || [];
    const row = (ic, href, text, tag, copyVal) => `<div class="ro-c"><span class="ro-c-ic">${ic}</span><a href="${esc(href)}">${esc(text)}</a>${tag}<button type="button" class="text-btn" data-copy="${esc(copyVal)}">Copy</button></div>`;
    const rows = [
      ...personal.map((e) => row("✉", `mailto:${e}`, e, `<span class="ro-tag">Personal</span>`, e)),
      ...phones.map((p) => row("☎", `tel:${p.replace(/[^\d+]/g, "")}`, p, `<span class="ro-tag">Mobile</span>`, p)),
      ...work.map((e) => `<div class="ro-c ro-work"><span class="ro-c-ic">✉</span><span>${esc(e)}</span><span class="ro-tag work" title="Their current employer's inbox. Most people prefer not to be recruited there.">Work · not recommended</span></div>`),
      cur.linkedin ? `<div class="ro-c"><span class="ro-c-ic li">in</span><a href="${esc(cur.linkedin)}" target="_blank" rel="noopener">LinkedIn profile ↗</a></div>` : "",
    ].filter(Boolean);

    // What's still available to unlock (not unlocked, not already searched without luck).
    const options = [
      { f: "email", label: "Personal email" },
      { f: "phone", label: "Mobile number" },
    ].filter((o) => !unlocked[o.f] && !notFound[o.f]);
    for (const f of [...picks]) if (!options.some((o) => o.f === f)) picks.delete(f);
    if (!picks.size && options.length) options.forEach((o) => picks.add(o.f));
    const total = [...picks].reduce((n, f) => n + (prices[f] || 0), 0);
    const busy = !!cur.busy;
    const missingNote = ["email", "phone"].filter((f) => notFound[f] && !unlocked[f]).map((f) => (f === "email" ? "personal email" : "mobile number"));

    $("#roContact").innerHTML = `${rows.join("")}
      ${options.length ? `
        <div class="ro-get">
          <div class="ro-picks" role="group" aria-label="What to unlock">
            ${options.map((o) => `<label class="ro-pick${picks.has(o.f) ? " on" : ""}"><input type="checkbox" value="${o.f}" ${picks.has(o.f) ? "checked" : ""} ${busy ? "disabled" : ""}/><span>${o.label}</span><b>${cr(prices[o.f])}</b></label>`).join("")}
          </div>
          <button type="button" class="btn-primary" id="roGet" ${!total || busy ? "disabled" : ""}>${busy ? "Looking up…" : `Unlock · ${cr(total)}`}</button>
          <span class="muted sm" id="roGetNote">${busy ? esc(cur.busyMsg || "Searching…") : "You're only charged for what we find."}</span>
        </div>` : ""}
      ${missingNote.length ? `<p class="muted sm">No ${missingNote.join(" or ")} on record for this person.</p>` : ""}
      ${cur.contactMsg ? `<p class="ro-note">${esc(cur.contactMsg)}</p>` : ""}`;
    updateSend();
  }

  function updateSend() {
    const c = cur.contact || {};
    const email = (c.personalEmails || (c.workEmails ? [] : c.emails || []))[0];
    const send = $("#roSend");
    $("#roSubject").classList.toggle("hidden", channel === "linkedin");
    if (channel === "linkedin") {
      send.textContent = "Copy & open LinkedIn";
      send.href = cur.linkedin || "#";
      send.classList.toggle("disabled", !cur.linkedin);
      send.title = cur.linkedin ? "Copies your message, then opens their LinkedIn profile" : "No LinkedIn profile on record";
    } else {
      send.textContent = "Open in email";
      const q = new URLSearchParams();
      if ($("#roSubject").value) q.set("subject", $("#roSubject").value);
      if ($("#roBody").value) q.set("body", $("#roBody").value);
      send.href = `mailto:${email ? encodeURIComponent(email) : ""}?${q.toString().replace(/\+/g, "%20")}`;
      send.classList.remove("disabled");
      send.title = email ? `Opens your email app to ${email}` : "Opens your email app; add their address there";
    }
    for (const b of wrap.querySelectorAll("#roChannel button")) b.classList.toggle("on", b.dataset.v === channel);
  }

  async function getContact() {
    const mine = cur;
    const want = [...picks];
    if (!want.length) return;
    cur.busy = true; cur.busyMsg = "Searching…"; cur.contactMsg = "";
    renderContact();
    try {
      let d = await post({ action: "contact", candidateId: cur.candidateId, want });
      // Some sources take up to a minute; keep asking while the sheet stays open on this person.
      const until = Date.now() + 3 * 60e3;
      while (d.pending && cur === mine && Date.now() < until) {
        cur.busyMsg = d.message || "Checking more sources…";
        renderContact();
        await new Promise((r) => setTimeout(r, 5000));
        if (cur !== mine || wrap.classList.contains("hidden")) return;
        d = await post({ action: "contact", candidateId: cur.candidateId, want });
      }
      if (cur !== mine) return;
      cur.busy = false;
      if (d.pending) { cur.contactMsg = "Still searching. Check back in a minute. You're only charged for what we find."; renderContact(); return; }
      if (d.contact) cur.contact = { ...(cur.contact || {}), ...d.contact };
      cur.workEmails = d.contact?.workEmails || [];
      const parts = [];
      if (d.charged) parts.push(`${cr(d.charged)} used.${d.balance != null ? ` ${d.balance} left.` : ""}`);
      if (d.message) parts.push(d.message);
      cur.contactMsg = parts.join(" ");
      if (d.balance != null) document.dispatchEvent(new CustomEvent("credits-changed", { detail: { balance: d.balance } }));
      renderContact();
    } catch (e) {
      if (cur !== mine) return;
      cur.busy = false;
      cur.contactMsg = e.message;
      renderContact();
      if (e.status === 402) window.openBuyCredits?.();
    }
  }

  async function draft() {
    const btn = $("#roDraft");
    btn.disabled = true; btn.textContent = "Drafting…";
    $("#roStatus").textContent = "";
    try {
      const me = window.__USER?.profile || {};
      const d = await post({ action: "draft", candidateId: cur.candidateId, projectId: cur.projectId, channel, recruiter: { name: me.full_name || "", company: me.company || "" } });
      if (channel === "email") $("#roSubject").value = d.subject || "";
      $("#roBody").value = d.body || "";
      aiDraft = d.body || "";
      $("#roStatus").textContent = "Drafted from the job and their background. Edit anything before sending.";
      updateSend();
    } catch (e) {
      $("#roStatus").textContent = e.message;
    } finally {
      btn.disabled = false; btn.textContent = "✦ Draft with AI";
    }
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
  const messageText = () => (channel === "email" && $("#roSubject").value ? `Subject: ${$("#roSubject").value}\n\n` : "") + $("#roBody").value;

  wrap.addEventListener("click", async (e) => {
    if (e.target.closest("[data-close]")) return close();
    const cp = e.target.closest("[data-copy]");
    if (cp) { await copy(cp.dataset.copy); cp.textContent = "Copied"; setTimeout(() => (cp.textContent = "Copy"), 1500); return; }
    if (e.target.id === "roGet") return getContact();
    if (e.target.closest("[data-style]")) return window.openWritingStyle?.();
    const ch = e.target.closest("#roChannel button");
    if (ch) { channel = ch.dataset.v; updateSend(); return; }
  });
  $("#roDraft").addEventListener("click", draft);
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
  // After a copy or "open in email/LinkedIn", ask; never assume it was sent.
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
    if (channel === "linkedin") { await copy($("#roBody").value); $("#roStatus").textContent = "Message copied. Paste it into LinkedIn."; }
    askSent();
  });
  wrap.addEventListener("click", (e) => {
    if (!e.target.closest("#roMarkSent") || !cur) return;
    document.dispatchEvent(new CustomEvent("outreach-sent", { detail: { candidateId: cur.candidateId, projectId: cur.projectId } }));
    $("#roSent").innerHTML = `<span>Marked as contacted.</span>`;
  });
  wrap.addEventListener("change", (e) => {
    const box = e.target.closest(".ro-pick input");
    if (!box) return;
    if (box.checked) picks.add(box.value); else picks.delete(box.value);
    if (!picks.size) { picks.add(box.value); box.checked = true; } // keep at least one
    renderContact();
  });
  for (const id of ["#roSubject", "#roBody"]) $(id).addEventListener("input", updateSend);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !wrap.classList.contains("hidden")) close(); });

  function close() { wrap.classList.add("hidden"); document.body.classList.remove("ro-locked"); }

  // opts: { candidateId, projectId, name, title, company, linkedin, contact }
  window.openReachOut = (opts) => {
    cur = { ...opts, contactMsg: "" };
    picks = new Set(["email", "phone"]);
    channel = (opts.contact?.personalEmails || []).length || !opts.linkedin ? "email" : "linkedin";
    $("#roTitle").textContent = `Reach out to ${String(opts.name || "this candidate").split(/\s+/)[0]}`;
    $("#roSub").textContent = [opts.name, [opts.title, opts.company].filter(Boolean).join(" at ")].filter(Boolean).join(" · ");
    $("#roSubject").value = ""; $("#roBody").value = ""; $("#roStatus").textContent = ""; aiDraft = "";
    $("#roSent").classList.add("hidden");
    $("#roSent").innerHTML = `<span>Sent it? Prospectly doesn't send messages, so mark it yourself to keep track.</span><button type="button" class="btn-secondary" id="roMarkSent">Mark as contacted</button>`;
    renderContact();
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
