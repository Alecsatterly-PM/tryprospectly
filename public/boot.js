// Starts the app once we know who's signed in and have loaded their saved workspace.
// Each account has its own workspace, so nothing is shared between people on one browser.
// The deploy stamps script links with ?v=<build>; scripts started from here carry the same one.
const BUILD_V = (document.currentScript?.src.match(/[?&]v=([\w-]+)/) || [])[1] || "";
(async () => {
  // The workspace loads alongside the sign-in check (not after it).
  const stateP = fetch("/api/me/state", { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const user = await window.prospectlyAuth.requireUser(); // redirects to sign-up if needed
  const state = await stateP;
  window.__USER = user;
  window.__USER_STATE = state;
  // Older versions kept the workspace in this browser for everyone. Clear it.
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("sourcing-agent:") || k === "prospectly:ats") localStorage.removeItem(k);
  } catch {}
  // The page scripts were already downloading (preloaded in the page head); run them in order.
  const run = (src) => new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = `/${src}${BUILD_V ? `?v=${BUILD_V}` : ""}`;
    s.async = false;
    s.onload = s.onerror = resolve;
    document.body.appendChild(s);
  });
  await Promise.all([run("app.js"), run("assist.js")]);
  // Show the page once it's fully drawn (two frames: styles and layout settle).
  requestAnimationFrame(() => requestAnimationFrame(bootReveal));
  run("insights.js"); // only needed for results; doesn't hold up the page
})();

// Never leave someone on the loading screen if something above fails.
function bootReveal() { document.documentElement.classList.remove("booting"); }
setTimeout(bootReveal, 12000);
