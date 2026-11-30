// Sign in / sign up: Google or emailed magic link, then a one-time "tell us about you" step.
(() => {
  const $ = (s) => document.querySelector(s);
  const auth = window.prospectlyAuth;
  const params = new URLSearchParams(location.search);
  // Only same-site paths are allowed as the destination after sign-in.
  // Signed-in people start at their jobs; someone who just signed up starts a first job.
  const nextGiven = !!params.get("next");
  const nextRaw = params.get("next") || "/jobs";
  const next = /^\/(?!\/)[\w\-./?=&%#]*$/.test(nextRaw) ? nextRaw : "/jobs";
  const isLogin = location.pathname.startsWith("/login");

  function show(id) {
    for (const v of document.querySelectorAll(".auth-view")) v.classList.toggle("hidden", v.id !== id);
    const focus = document.querySelector(`#${id} input:not([type=radio])`);
    if (focus && matchMedia("(pointer: fine)").matches) focus.focus();
  }
  function error(el, msg) { el.textContent = msg; el.classList.toggle("hidden", !msg); }

  // Copy for "Sign in" vs "Create account" (the buttons do the same thing either way).
  function setMode(login) {
    $("#startEyebrow").textContent = login ? "Welcome back" : "Start sourcing";
    $("#startTitle").textContent = login ? "Sign in to Prospectly" : "Create your free account";
    $("#startSub").textContent = login
      ? "Use the same Google account or email you signed up with."
      : "Searching, screening and market insights are free. You only pay for the profiles you unlock.";
    $("#switchLine").firstChild.textContent = login ? "New to Prospectly? " : "Already have an account? ";
    $("#switchLink").textContent = login ? "Create an account" : "Sign in";
    $("#switchLink").href = `${login ? "/signup" : "/login"}?next=${encodeURIComponent(next)}`;
    document.title = `${login ? "Sign in" : "Create your account"} · Prospectly`;
  }
  setMode(isLogin);
  $("#switchLink").addEventListener("click", (e) => {
    e.preventDefault();
    const login = $("#startTitle").textContent.startsWith("Create");
    history.replaceState(null, "", `${login ? "/login" : "/signup"}?next=${encodeURIComponent(next)}`);
    setMode(login);
  });

  const redirectTo = () => `${location.origin}/login?next=${encodeURIComponent(next)}`;

  async function route() {
    const { enabled } = await auth.ready;
    if (!enabled) return show("vOff");
    // Errors handed back by Google or an expired magic link.
    const hashErr = new URLSearchParams(location.hash.slice(1)).get("error_description");
    const urlErr = params.get("error_description") || hashErr;
    const user = await auth.getUser();
    if (!user) {
      show("vStart");
      if (urlErr) {
        // The link was already used (often by an email app previewing it) or expired: the code
        // in the same email still works.
        let saved = "";
        try { saved = localStorage.getItem("pl_email") || ""; } catch {}
        if (saved && /expired|invalid/i.test(urlErr)) {
          lastEmail = saved;
          $("#sentTo").textContent = saved;
          show("vSent");
          error($("#codeError"), "That link was already used or has expired. Enter the 6-digit code from the same email instead.");
          return;
        }
        error($("#startError"), /expired|invalid/i.test(urlErr) ? "That sign-in link was already used or has expired. Send yourself a new one; the email also has a code you can type in." : urlErr);
      }
      return;
    }
    const profile = await auth.getProfile(user);
    if (profile) return location.replace(next);
    $("#profileEmail").textContent = user.email || "your account";
    const meta = user.user_metadata || {};
    if (meta.full_name || meta.name) $("#fullName").value = meta.full_name || meta.name;
    show("vProfile");
  }

  // Google
  $("#googleBtn").addEventListener("click", async () => {
    error($("#startError"), "");
    const { error: err } = await auth.client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: redirectTo() } });
    if (err) error($("#startError"), err.message.includes("provider is not enabled") ? "Google sign-in isn't switched on yet. Use your email for now." : err.message);
  });

  // LinkedIn: the button shows only once the provider is switched on in Supabase.
  auth.ready.then(async ({ enabled, config }) => {
    if (!enabled || !config?.auth) return;
    const s = await fetch(`${config.auth.url}/auth/v1/settings`, { headers: { apikey: config.auth.publishableKey } }).then((r) => r.json()).catch(() => null);
    if (s?.external?.linkedin_oidc) $("#linkedinBtn").classList.remove("hidden");
  });
  $("#linkedinBtn").addEventListener("click", async () => {
    error($("#startError"), "");
    const { error: err } = await auth.client.auth.signInWithOAuth({ provider: "linkedin_oidc", options: { redirectTo: redirectTo() } });
    if (err) error($("#startError"), /not enabled/i.test(err.message) ? "LinkedIn sign-in isn't switched on yet. Use Google or your email for now." : err.message);
  });

  // Magic link
  let lastEmail = "";
  const friendly = (err) => {
    const wait = err.message.match(/after (\d+) seconds?/i);
    return wait
      ? `For security, please wait ${wait[1]} seconds before asking for another email.`
      : /rate limit/i.test(err.message)
        ? "We've hit our limit for sign-in emails right now. Try again in a little while, or continue with Google."
        : err.message;
  };
  async function sendLink(btn) {
    const resending = btn.id === "resendBtn";
    const email = resending ? lastEmail : $("#email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { error($("#startError"), "Enter a valid email address."); $("#email").focus(); return; }
    error($("#startError"), "");
    const label = btn.textContent;
    btn.disabled = true; btn.classList.add("loading"); btn.textContent = "Sending…";
    try {
      const { error: err } = await auth.client.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo(), shouldCreateUser: true } });
      if (err) throw err;
      lastEmail = email;
      try { localStorage.setItem("pl_email", email); } catch {}
      $("#sentTo").textContent = email;
      error($("#codeError"), "");
      $("#code").value = "";
      show("vSent");
      if (resending) { $("#resendNote").textContent = "Sent. Use the newest email: older links and codes stop working."; $("#resendNote").classList.remove("hidden"); }
      else setTimeout(() => $("#code").focus(), 50);
    } catch (err) {
      if (resending) { error($("#codeError"), friendly(err)); return; }
      error($("#startError"), friendly(err));
      show("vStart");
    } finally {
      btn.disabled = false; btn.classList.remove("loading"); btn.textContent = label;
    }
  }
  $("#emailForm").addEventListener("submit", (e) => { e.preventDefault(); sendLink($("#emailBtn")); });
  $("#resendBtn").addEventListener("click", () => sendLink($("#resendBtn")));

  // The code from the email: works even if the link was already opened (e.g. by an email
  // scanner or on another device) or has been used.
  $("#codeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = $("#code").value.replace(/\D/g, "");
    if (token.length < 6) { error($("#codeError"), "Enter the 6-digit code from the email."); $("#code").focus(); return; }
    const btn = $("#codeBtn");
    btn.disabled = true; btn.textContent = "Signing in…";
    error($("#codeError"), "");
    try {
      const email = lastEmail || (() => { try { return localStorage.getItem("pl_email") || ""; } catch { return ""; } })();
      const { error: err } = await auth.client.auth.verifyOtp({ email, token, type: "email" });
      if (err) throw err;
      route();
    } catch (err) {
      error($("#codeError"), /expired|invalid/i.test(err.message) ? "That code didn't work. Check you're using the newest email, or send a new code." : friendly(err));
    } finally {
      btn.disabled = false; btn.textContent = "Sign in";
    }
  });
  $("#otherEmail").addEventListener("click", () => { $("#email").value = ""; show("vStart"); });

  // Signup step
  $("#profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const full_name = $("#fullName").value.trim();
    const company = $("#company").value.trim();
    const role = document.querySelector("input[name=role]:checked")?.value;
    if (!full_name) return (error($("#profileError"), "Add your name."), $("#fullName").focus());
    if (!company) return (error($("#profileError"), "Add your company."), $("#company").focus());
    if (!role) return error($("#profileError"), "Choose what best describes you.");
    error($("#profileError"), "");
    const btn = $("#profileBtn");
    btn.disabled = true; btn.classList.add("loading"); btn.textContent = "Setting up…";
    try {
      await auth.saveProfile(await auth.getUser(), { full_name, company, role });
      location.replace(nextGiven ? next : "/app?new=1");
    } catch (err) {
      error($("#profileError"), `Couldn't save your details: ${err.message}`);
      btn.disabled = false; btn.classList.remove("loading"); btn.textContent = "Start sourcing";
    }
  });
  $("#signOutBtn").addEventListener("click", () => auth.signOut());

  // Finishing a sign-in in another tab (magic link) moves this one along too.
  auth.ready.then(({ enabled }) => {
    if (enabled) auth.client.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_IN" && !$("#vSent").classList.contains("hidden")) route(); });
  });

  route();
})();
