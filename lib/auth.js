// Sign-in: Supabase Auth (Google and email magic link). The browser signs in with
// supabase-js and sends its access token on every /api call; the server checks it here.
//
// Turned on by SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY. Without them (local dev,
// demo mode) every request is allowed, so the app still runs with no setup.

const cache = new Map(); // token -> { user, until }
const CACHE_MS = 5 * 60 * 1000;

export function authConfig(env = (k) => process.env[k]) {
  const url = (env("SUPABASE_URL") || "").replace(/\/+$/, "");
  const key = env("SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY") || "";
  return url && key ? { url, key } : null;
}

export class AuthError extends Error {
  constructor(message = "Please sign in to continue.") { super(message); this.status = 401; }
}

// Returns { id, email } for a valid token, null when auth is off, throws AuthError otherwise.
export async function requireUser(authorization, env) {
  const cfg = authConfig(env);
  if (!cfg) return null;
  const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.length > 4096) throw new AuthError();
  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) return hit.user;
  const res = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: { apikey: cfg.key, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res || res.status >= 500) throw new AuthError("Sign-in is temporarily unavailable. Try again in a moment.");
  if (!res.ok) throw new AuthError("Your session has expired. Please sign in again.");
  const u = await res.json();
  const meta = u.user_metadata || {};
  const user = { id: u.id, email: u.email || null, emailVerified: !!(u.email_confirmed_at || u.confirmed_at), name: meta.full_name || meta.name || null };
  if (cache.size > 5000) cache.clear();
  cache.set(token, { user, until: Date.now() + CACHE_MS });
  return user;
}

// ---- Admins ------------------------------------------------------------------------
// The admin page (search log, accounts, adding credits) is for Next Hustle staff only: anyone
// signed in with a verified @nexthustle.com email. Setting ADMIN_EMAILS narrows it to those
// addresses (still on the domain).
export const ADMIN_DOMAIN = "nexthustle.com";

export function isAdminEmail(email, env = (k) => process.env[k]) {
  const e = String(email || "").trim().toLowerCase();
  // Exactly one @, and the domain itself (not a lookalike such as evilnexthustle.com).
  const [local, domain, extra] = e.split("@");
  if (!local || extra !== undefined || domain !== ADMIN_DOMAIN) return false;
  const list = String(env("ADMIN_EMAILS") || "").split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  return list.length ? list.includes(e) : true;
}

export class ForbiddenError extends Error {
  constructor(message) { super(message); this.status = 403; }
}

// Returns the admin user. With sign-in off (local dev / demo) everyone is allowed.
export async function requireAdmin(authorization, env = (k) => process.env[k]) {
  const user = await requireUser(authorization, env);
  if (!user) return { id: "local", email: null, local: true };
  if (!user.emailVerified || !isAdminEmail(user.email, env)) {
    throw new ForbiddenError(`This page is for Next Hustle admins. You're signed in as ${user.email || "an account without an email"}.`);
  }
  return user;
}

// Netlify Functions: only Next Hustle admins.
export function withAdmin(handler) {
  return async (req, context) => {
    let user;
    try {
      user = await requireAdmin(req.headers.get("authorization"));
    } catch (err) {
      return Response.json({ error: err.message, auth: err.status === 401 }, { status: err.status || 401 });
    }
    return handler(req, context, user);
  };
}

// Netlify Functions: wrap a handler so it only runs for signed-in users.
export function withAuth(handler) {
  return async (req, context) => {
    let user;
    try {
      user = await requireUser(req.headers.get("authorization"));
    } catch (err) {
      return Response.json({ error: err.message, auth: true }, { status: 401 });
    }
    return handler(req, context, user);
  };
}

// Express: same check as middleware; sets req.user.
export function expressAuth() {
  return async (req, res, next) => {
    try {
      req.user = await requireUser(req.get("authorization"));
      next();
    } catch (err) {
      res.status(401).json({ error: err.message, auth: true });
    }
  };
}

// Public settings the browser needs to start supabase-js (both values are public by design).
export function publicAuthConfig(env) {
  const cfg = authConfig(env);
  return cfg ? { url: cfg.url, publishableKey: cfg.key } : null;
}
