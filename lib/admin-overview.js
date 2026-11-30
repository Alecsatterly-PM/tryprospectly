// Admin: every account with who they are, how they signed in, and what they've bought.
// Joins the accounts store with (when Supabase is configured) the profiles table, the auth
// users list and the credit ledger. Metrics are computed in the browser so filters apply.
import { supabaseConfigured, supabaseSecret } from "./store.js";
import { PACKS } from "./billing.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Next Hustle staff and our own test accounts: excluded from metrics by default.
const INTERNAL = /@(nexthustle\.com|tryprospectly\.com|example\.com)$/i;
const isTestRef = (ref) => /_test_/.test(String(ref || ""));
const priceFor = (credits) => (PACKS.find((p) => p.credits === credits)?.amount ?? 0) / 100;

async function sb(path, { auth = false } = {}) {
  const url = `${String(process.env.SUPABASE_URL).replace(/\/$/, "")}${path}`;
  const key = supabaseSecret();
  const res = await fetch(url, { headers: { apikey: key, ...(auth ? { Authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${path.split("?")[0]} ${res.status}`);
  return res.json();
}

async function supabaseExtras() {
  if (!supabaseConfigured()) return { profiles: [], users: [], purchases: [] };
  const [profiles, users, purchases] = await Promise.all([
    sb("/rest/v1/profiles?select=id,full_name,company,role,created_at").catch(() => []),
    (async () => {
      const all = [];
      for (let page = 1; page <= 20; page++) {
        const d = await sb(`/auth/v1/admin/users?page=${page}&per_page=200`, { auth: true }).catch(() => null);
        const list = d?.users || [];
        all.push(...list);
        if (list.length < 200) break;
      }
      return all;
    })(),
    sb("/rest/v1/credit_ledger?select=user_id,delta,reason,ref,created_at&ref=like.stripe:*&order=created_at.asc&limit=10000").catch(() => []),
  ]);
  return { profiles, users, purchases };
}

export async function accountOverview(store) {
  const { blobs } = await store.list({ prefix: "a/" });
  const accounts = (await Promise.all(blobs.map(({ key }) => store.get(key, { type: "json" }).catch(() => null)))).filter(Boolean);
  const { profiles, users, purchases } = await supabaseExtras();
  const profileOf = new Map(profiles.map((p) => [p.id, p]));
  const userOf = new Map(users.map((u) => [u.id, u]));

  // Purchases: the ledger table when there is one, plus what's on each account record (the
  // two overlap; a Stripe reference is only counted once).
  const buys = new Map(); // uid -> Map(ref -> { credits, at, test })
  const addBuy = (uid, ref, credits, at) => {
    if (!uid || !ref || !(credits > 0)) return;
    if (!buys.has(uid)) buys.set(uid, new Map());
    const m = buys.get(uid);
    if (!m.has(ref)) m.set(ref, { credits, at, test: isTestRef(ref) });
  };
  for (const r of purchases) addBuy(r.user_id, r.ref, r.delta, Date.parse(r.created_at));
  for (const a of accounts) for (const e of a.ledger || []) if (String(e.ref || "").startsWith("stripe:")) addBuy(a.userId, e.ref, e.delta, e.at);

  const rows = accounts.map((a) => {
    const p = profileOf.get(a.userId) || {};
    const u = userOf.get(a.userId) || {};
    const list = [...(buys.get(a.userId)?.values() || [])].sort((x, y) => x.at - y.at);
    const live = list.filter((b) => !b.test);
    const email = a.email || u.email || null;
    return {
      userId: a.userId,
      email,
      name: p.full_name || u.user_metadata?.full_name || u.user_metadata?.name || null,
      company: p.company || null,
      role: p.role || null,
      provider: u.app_metadata?.provider || (u.id ? "email" : null),
      createdAt: a.createdAt || Date.parse(u.created_at) || null,
      lastSignInAt: Date.parse(u.last_sign_in_at) || null,
      balance: (a.granted || 0) - (a.used || 0),
      used: a.used || 0,
      purchases: live.length,
      creditsBought: live.reduce((s, b) => s + b.credits, 0),
      spent: live.reduce((s, b) => s + priceFor(b.credits), 0),
      firstPurchaseAt: live[0]?.at || null,
      lastPurchaseAt: live.at(-1)?.at || null,
      purchaseLog: live.map((b) => ({ at: b.at, credits: b.credits, amount: priceFor(b.credits) })),
      testPurchases: list.length - live.length,
      autoTopup: !!a.autoTopup?.enabled,
      internal: !UUID.test(a.userId) || INTERNAL.test(email || ""),
      deleted: !!users.length && UUID.test(a.userId) && !u.id, // account record left after the sign-in was removed
    };
  });
  return { rows: rows.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)), generatedAt: Date.now() };
}
