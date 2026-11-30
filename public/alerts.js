// Weekly alert for a job: a sheet to turn it on/off and set the weekly credit cap.
// window.openJobAlert(projectId, title, onChange(alert)); window.fetchJobAlert(projectId).
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const CAPS = [3, 5, 10, 25];
  const day = (t) => new Date(t).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  let wrap = null;

  window.fetchJobAlert = async (pid) => {
    try { const r = await fetch(`/api/me/alerts?project=${encodeURIComponent(pid)}`, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
  };

  function close() {
    wrap?.remove();
    wrap = null;
    document.body.classList.remove("fs-locked");
  }

  function lastLine(a) {
    const l = a.last;
    if (!l) return "";
    const when = new Date(l.at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    if (l.outcome === "no_credits") return `Last run ${when}: skipped, out of credits.`;
    if (l.outcome === "error") return `Last run ${when}: didn't finish. It'll try again next week.`;
    return `Last run ${when}: ${l.added ? `${l.added} new candidate${l.added === 1 ? "" : "s"}` : "no one new"}${l.charged ? `, ${l.charged} credit${l.charged === 1 ? "" : "s"} used` : ""}.`;
  }

  window.openJobAlert = async (pid, title, onChange) => {
    close();
    const a = (await window.fetchJobAlert(pid)) || { enabled: false, maxNew: 5 };
    let on = !!a.enabled, cap = a.maxNew || 5;
    wrap = document.createElement("div");
    wrap.className = "fs-wrap";
    wrap.innerHTML = `
      <div class="fs-scrim" data-close></div>
      <div class="fs-sheet al-sheet" role="dialog" aria-modal="true" aria-labelledby="alH">
        <div class="fs-head"><div><h2 id="alH">Weekly alert</h2><div class="muted sm">${esc(title || "")}</div></div><button type="button" class="fs-x" data-close aria-label="Close">×</button></div>
        <div class="fs-body">
          <label class="al-switch"><input type="checkbox" id="alOn" ${on ? "checked" : ""} /><span class="al-track" aria-hidden="true"></span><span><b>Look for new people every week</b><span class="muted sm">Prospectly searches this job again and adds anyone new to Suggested. You'll see it in Activity and get an email.</span></span></label>
          <fieldset class="al-cap" ${on ? "" : "disabled"}>
            <legend>New people per week, at most</legend>
            <div class="al-seg" role="radiogroup">${CAPS.map((n) => `<label><input type="radio" name="alCap" value="${n}" ${n === cap ? "checked" : ""} /><span>${n}</span></label>`).join("")}</div>
            <p class="al-cost" id="alCost"></p>
          </fieldset>
          <p class="muted sm" id="alWhen"></p>
          <p class="note err hidden" id="alErr"></p>
          <div class="al-acts"><button type="button" class="btn-secondary" data-close>Cancel</button><button type="button" class="btn-primary" id="alSave">Save</button></div>
        </div>
      </div>`;
    document.body.append(wrap);
    document.body.classList.add("fs-locked");
    const $ = (s) => wrap.querySelector(s);
    const paint = () => {
      $(".al-cap").disabled = !on;
      $("#alCost").innerHTML = `Uses up to <b>${cap} credit${cap === 1 ? "" : "s"} a week</b>, only for people you haven't unlocked before. Anyone you've already unlocked is free. If you're out of credits, that week is skipped.`;
      $("#alWhen").textContent = [on ? (a.enabled && a.nextRunAt ? `Next search ${day(a.nextRunAt)}.` : "First search a week from today.") : "Off. Nothing runs and no credits are used.", lastLine(a)].filter(Boolean).join(" ");
    };
    paint();
    wrap.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); });
    $("#alOn").addEventListener("change", (e) => { on = e.target.checked; paint(); });
    wrap.querySelectorAll("input[name=alCap]").forEach((r) => r.addEventListener("change", () => { cap = Number(r.value); paint(); }));
    $("#alSave").addEventListener("click", async () => {
      const btn = $("#alSave");
      btn.disabled = true;
      try {
        const r = await fetch("/api/me/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: pid, enabled: on, maxNew: cap }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(out.error || "Couldn't save the alert.");
        close();
        onChange?.(out);
      } catch (err) {
        $("#alErr").textContent = err.message;
        $("#alErr").classList.remove("hidden");
        btn.disabled = false;
      }
    });
    $("#alOn").focus();
  };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && wrap) close(); });
})();
