// Starts the app once we know who's signed in and have loaded their saved workspace.
// Each account has its own workspace, so nothing is shared between people on one browser.
(async () => {
  const user = await window.prospectlyAuth.requireUser(); // redirects to sign-up if needed
  let state = {};
  try {
    const res = await fetch("/api/me/state", { cache: "no-store" });
    if (res.ok) state = await res.json();
  } catch {}
  window.__USER = user;
  window.__USER_STATE = state;
  // Older versions kept the workspace in this browser for everyone. Clear it.
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("sourcing-agent:") || k === "prospectly:ats") localStorage.removeItem(k);
  } catch {}
  for (const src of ["app.js", "assist.js", "insights.js"]) {
    await new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = s.onerror = resolve;
      document.body.appendChild(s);
    });
  }
  // Show the page once it's fully drawn (two frames: styles and layout settle).
  requestAnimationFrame(() => requestAnimationFrame(bootReveal));
})();

// Never leave someone on the loading screen if something above fails.
function bootReveal() { document.documentElement.classList.remove("booting"); }
setTimeout(bootReveal, 12000);
