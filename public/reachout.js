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
      </section>
    </div>`;
  document.body.appendChild(wrap);
  const $ = (s) => wrap.querySelector(s);

  let cur = null; // { candidateId, projectId, name, linkedin, contact }
  let channel = "email";

  const post = async (body) => {
    const r = await fetch("/api/me/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong."), { status: r.status });
    return d;
  };

  function renderContact() {
    const c = cur.contact || {};
    const personal = c.personalEmails || (c.workEmails ? [] : c.emails || []);
    const work = c.workEmails || cur.workEmails || [];
    const phones = c.phones || [];
    const emails = personal; // what counts for outreach
    const row = (ic, href, text, tag, copyVal) => `<div class="ro-c"><span class="ro-c-ic">${ic}</span><a href="${esc(href)}">${esc(text)}</a>${tag}<button type="button" class="text-btn" data-copy="${esc(copyVal)}">Copy</button></div>`;
    const rows = [
      ...personal.map((e) => row("✉", `mailto:${e}`, e, `<span class="ro-tag">Personal</span>`, e)),
      ...phones.map((p) => row("☎", `tel:${p.replace(/[^\d+]/g, "")}`, p, `<span class="ro-tag">Phone</span>`, p)),
      ...work.map((e) => `<div class="ro-c ro-work"><span class="ro-c-ic">✉</span><span>${esc(e)}</span><span class="ro-tag work" title="Their current employer's inbox. Most people prefer not to be recruited there.">Work · not recommended</span></div>`),
      cur.linkedin ? `<div class="ro-c"><span class="ro-c-ic li">in</span><a href="${esc(cur.linkedin)}" target="_blank" rel="noopener">LinkedIn profile ↗</a></div>` : "",
    ].filter(Boolean);
    $("#roContact").innerHTML = `${rows.join("")}
      ${emails.length || phones.length ? "" : `
        <div class="ro-get">
          <button type="button" class="btn-primary" id="roGet">Get personal email &amp; phone · 1 credit</button>
          <span class="muted sm">Only charged if we find a personal email or phone number.</span>
        </div>`}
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

  async function getContact(btn) {
    btn.disabled = true; btn.textContent = "Looking up…";
    const mine = cur;
    try {
      let d = await post({ action: "contact", candidateId: cur.candidateId });
      // Some sources take up to a minute; keep asking while the sheet stays open on this person.
      const until = Date.now() + 3 * 60e3;
      while (d.pending && cur === mine && Date.now() < until) {
        const note = wrap.querySelector(".ro-get .muted");
        if (note) note.textContent = d.message || "Checking more sources…";
        await new Promise((r) => setTimeout(r, 5000));
        if (cur !== mine || wrap.classList.contains("hidden")) return;
        d = await post({ action: "contact", candidateId: cur.candidateId });
      }
      if (cur !== mine) return;
      if (d.pending) { cur.contactMsg = "Still searching. Check back in a minute. You're only charged if we find something."; renderContact(); return; }
      if (d.found) {
        cur.contact = { ...(cur.contact || {}), ...d.contact };
        cur.contactMsg = d.charged ? `1 credit used. ${d.balance != null ? `${d.balance} left.` : ""}` : "";
        if (d.balance != null) document.dispatchEvent(new CustomEvent("credits-changed", { detail: { balance: d.balance } }));
      } else { cur.contactMsg = d.message; cur.workEmails = d.workEmails || []; }
      renderContact();
    } catch (e) {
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
    if (e.target.id === "roGet") return getContact(e.target);
    const ch = e.target.closest("#roChannel button");
    if (ch) { channel = ch.dataset.v; updateSend(); return; }
  });
  $("#roDraft").addEventListener("click", draft);
  $("#roCopy").addEventListener("click", async () => {
    const ok = await copy(messageText());
    $("#roStatus").textContent = ok ? "Message copied." : "Couldn't copy; select the text and copy it.";
  });
  $("#roSend").addEventListener("click", async (e) => {
    if ($("#roSend").classList.contains("disabled")) { e.preventDefault(); return; }
    if (channel === "linkedin") { await copy($("#roBody").value); $("#roStatus").textContent = "Message copied. Paste it into LinkedIn."; }
  });
  for (const id of ["#roSubject", "#roBody"]) $(id).addEventListener("input", updateSend);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !wrap.classList.contains("hidden")) close(); });

  function close() { wrap.classList.add("hidden"); document.body.classList.remove("ro-locked"); }

  // opts: { candidateId, projectId, name, title, company, linkedin, contact }
  window.openReachOut = (opts) => {
    cur = { ...opts, contactMsg: "" };
    channel = (opts.contact?.personalEmails || []).length || !opts.linkedin ? "email" : "linkedin";
    $("#roTitle").textContent = `Reach out to ${String(opts.name || "this candidate").split(/\s+/)[0]}`;
    $("#roSub").textContent = [opts.name, [opts.title, opts.company].filter(Boolean).join(" at ")].filter(Boolean).join(" · ");
    $("#roSubject").value = ""; $("#roBody").value = ""; $("#roStatus").textContent = "";
    renderContact();
    wrap.classList.remove("hidden");
    document.body.classList.add("ro-locked");
  };
})();
