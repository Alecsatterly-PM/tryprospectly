// Prospectly sign-in (Supabase Auth: Google or an emailed magic link).
//
// Loaded before the page's own script. It:
//  - starts supabase-js when the server has auth configured (/api/config -> auth),
//  - adds the signed-in user's access token to every same-origin /api request,
//  - sends people who aren't signed in (or haven't finished signup) to /signup.
// With auth not configured (local dev, demo mode) everything is allowed.
(() => {
  const nativeFetch = window.fetch.bind(window);
  let client = null;

  // The public settings rarely change, so the copy from the last visit starts sign-in at once;
  // a fresh copy is fetched in the background for next time.
  const CFG_KEY = "pl_cfg";
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CFG_KEY) || "null"); } catch {}
  const fresh = nativeFetch("/api/config")
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((cfg) => { if (cfg) { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch {} } return cfg; });
  window.__configP = fresh.then((c) => c || cached || {});
  const ready = (cached?.auth ? Promise.resolve(cached) : fresh.then((c) => c || {}))
    .then((cfg) => {
      if (cfg.auth && window.supabase) {
        client = window.supabase.createClient(cfg.auth.url, cfg.auth.publishableKey, {
          auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        });
      }
      return { enabled: !!client, config: cfg };
    });

  async function token() {
    await ready;
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data.session?.access_token || null;
  }

  const isApi = (input) => {
    const url = typeof input === "string" ? input : input?.url || "";
    try { const u = new URL(url, location.href); return u.origin === location.origin && u.pathname.startsWith("/api/") && u.pathname !== "/api/config"; } catch { return false; }
  };

  window.fetch = async (input, init = {}) => {
    if (!isApi(input)) return nativeFetch(input, init);
    const t = await token();
    const headers = new Headers(init.headers || (typeof input !== "string" ? input.headers : undefined));
    if (t) headers.set("Authorization", `Bearer ${t}`);
    const res = await nativeFetch(input, { ...init, headers });
    // A token the server rejected means the session expired. (No token at all is
    // handled by requireUser, which sends the visitor to sign up.)
    if (res.status === 401 && t && client && !location.pathname.startsWith("/admin")) {
      const body = await res.clone().json().catch(() => ({}));
      if (body.auth) goToSignIn("login");
    }
    return res;
  };

  let leaving = false;
  function goToSignIn(mode = "signup") {
    if (leaving) return;
    leaving = true;
    const next = location.pathname + location.search;
    location.replace(`/${mode}?next=${encodeURIComponent(next)}`);
  }

  async function getUser() {
    await ready;
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data.session?.user || null;
  }

  // The signup step: a profile row (name, company, role) for each user.
  async function getProfile(user) {
    if (!client || !user) return null;
    const { data, error } = await client.from("profiles").select("full_name, company, role").eq("id", user.id).maybeSingle();
    if (error) { console.warn("profiles:", error.message); return { unavailable: true }; }
    return data;
  }

  async function saveProfile(user, profile) {
    const { error } = await client.from("profiles").upsert({ id: user.id, email: user.email, ...profile });
    if (error) throw new Error(error.message);
  }

  // For pages that need a signed-in, onboarded user (the app). Resolves with the user.
  async function requireUser() {
    const { enabled } = await ready;
    if (!enabled) { document.documentElement.classList.remove("auth-pending"); return null; }
    const user = await getUser();
    if (!user) { goToSignIn("signup"); return new Promise(() => {}); }
    const profile = await getProfile(user);
    if (!profile) { goToSignIn("signup"); return new Promise(() => {}); }
    document.documentElement.classList.remove("auth-pending");
    return { ...user, profile };
  }

  async function signOut() {
    await ready;
    if (client) await client.auth.signOut();
    location.href = "/";
  }

  window.prospectlyAuth = { ready, requireUser, getUser, getProfile, saveProfile, signOut, get client() { return client; } };
})();
