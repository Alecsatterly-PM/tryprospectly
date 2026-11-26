// App data storage. In production everything lives in Supabase Postgres (table public.kv, one
// row per record, grouped by store name), reached over its REST API with the server-only secret
// key. Locally, and if Supabase isn't configured, Netlify Blobs / a local folder are used instead.
//
// Every store offers the interface the app already used with Netlify Blobs:
//   get(key, { type: "json" }), setJSON(key, value), list({ prefix }) -> { blobs: [{ key }] }, delete(key)
// plus two safe-update helpers that Supabase does in one step:
//   createJSON(key, value) -> true if created, false if it already existed
//   patchJSON(key, fields)  -> merge top-level fields into a record
// and, for the accounts store, credit(...) -> change credits in one locked step (see credit_apply).
//
// While moving off Netlify Blobs, LEGACY_BLOBS=true makes a record missing in Supabase fall back
// to the old Blobs copy (and copies it over), and list() includes old keys too.

// PostgREST filter values (eq./like.) are taken literally after the operator.
const enc = (v) => encodeURIComponent(String(v));

// The server-only key. Also accepted under the name "supabase" (how it was first saved in Netlify).
export const supabaseSecret = (env = (k) => process.env[k]) => env("SUPABASE_SECRET_KEY") || env("supabase") || null;

export function supabaseConfigured(env = (k) => process.env[k]) {
  return !!(env("SUPABASE_URL") && supabaseSecret(env));
}

export function supabaseStore(name, { url = process.env.SUPABASE_URL, key = supabaseSecret(), legacy = null } = {}) {
  const rest = `${url.replace(/\/$/, "")}/rest/v1`;
  const headers = { apikey: key, "Content-Type": "application/json" };
  const call = async (path, init = {}, tries = 2) => {
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(`${rest}${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) });
        if (res.status >= 500 && i < tries) throw new Error(`supabase ${res.status}`);
        return res;
      } catch (err) {
        if (i >= tries) throw err;
        await new Promise((r) => setTimeout(r, 250 * (i + 1)));
      }
    }
  };
  const fail = async (res, what) => { const t = await res.text().catch(() => ""); return Object.assign(new Error(`${what} failed (${res.status}): ${t.slice(0, 200)}`), { status: res.status, body: t }); };
  const where = (k) => `store=eq.${enc(name)}&key=eq.${enc(k)}`;

  const store = {
    name,
    async get(k) {
      const res = await call(`/kv?${where(k)}&select=value`);
      if (!res.ok) throw await fail(res, `read ${name}/${k}`);
      const rows = await res.json();
      if (rows.length) return rows[0].value;
      if (legacy) {
        const old = await legacy.get(k, { type: "json" }).catch(() => null);
        if (old != null) { await store.createJSON(k, old).catch(() => {}); return old; }
      }
      return null;
    },
    async setJSON(k, value) {
      const res = await call(`/kv?on_conflict=store,key`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ store: name, key: k, value, updated_at: new Date().toISOString() }) });
      if (!res.ok) throw await fail(res, `write ${name}/${k}`);
    },
    async createJSON(k, value) {
      const res = await call(`/kv?on_conflict=store,key`, { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify({ store: name, key: k, value }) });
      if (!res.ok) throw await fail(res, `create ${name}/${k}`);
      return (await res.json()).length > 0;
    },
    async patchJSON(k, fields) {
      const res = await call(`/rpc/kv_patch`, { method: "POST", body: JSON.stringify({ p_store: name, p_key: k, p_fields: fields }) });
      if (!res.ok) throw await fail(res, `patch ${name}/${k}`);
      return res.json();
    },
    async delete(k) {
      const res = await call(`/kv?${where(k)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      if (!res.ok) throw await fail(res, `delete ${name}/${k}`);
    },
    async list({ prefix = "" } = {}) {
      const keys = [];
      const like = prefix ? `&key=like.${enc(prefix.replace(/[%_*]/g, (c) => `\\${c}`) + "*")}` : "";
      for (let from = 0; ; from += 1000) {
        const res = await call(`/kv?store=eq.${enc(name)}${like}&select=key&order=key`, { headers: { Range: `${from}-${from + 999}`, "Range-Unit": "items" } });
        if (!res.ok) throw await fail(res, `list ${name}`);
        const rows = await res.json();
        keys.push(...rows.map((r) => r.key));
        if (rows.length < 1000) break;
      }
      if (legacy) {
        const seen = new Set(keys);
        const old = await legacy.list(prefix ? { prefix } : undefined).catch(() => ({ blobs: [] }));
        for (const b of old.blobs || []) if (!seen.has(b.key)) keys.push(b.key);
      }
      return { blobs: keys.map((key) => ({ key })) };
    },
  };
  if (name === "accounts") {
    // Change credits in one locked step. Throws { code: "insufficient" } when spending more than
    // the balance with requireBalance. Returns the updated account, or { duplicate: true }.
    store.credit = async (uid, { used = 0, granted = 0, reason = "", ref = null, requireBalance = false, extra = {} }) => {
      if (legacy) await store.get(`a/${uid}`); // make sure an old account has been copied over
      const res = await call(`/rpc/credit_apply`, { method: "POST", body: JSON.stringify({ p_user: uid, p_used: used, p_granted: granted, p_reason: reason, p_ref: ref, p_require_balance: requireBalance, p_extra: extra }) }, 0);
      if (!res.ok) {
        const err = await fail(res, "credit change");
        if (/insufficient_credits/.test(err.body)) err.code = "insufficient";
        else if (/no_account/.test(err.body)) err.code = "no_account";
        else if (/duplicate key|credit_ledger_ref_key/.test(err.body)) return { duplicate: true };
        throw err;
      }
      return res.json();
    };
  }
  return store;
}

// The store the app should use for `name`: Supabase when configured, else `fallback()`.
export function openStore(name, fallback, env = (k) => process.env[k]) {
  if (!supabaseConfigured(env)) return fallback();
  const legacy = env("LEGACY_BLOBS") === "true" ? fallback() : null;
  return supabaseStore(name, { url: env("SUPABASE_URL"), key: supabaseSecret(env), legacy });
}
