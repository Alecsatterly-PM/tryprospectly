import { test } from "node:test";
import assert from "node:assert";
process.env.PUBLIC_URL = "https://tryprospectly.com";
process.env.NEXTHUSTLE_URL = "https://nh.example";
const nh = await import("../lib/nexthustle.js");

const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); }, async delete(k) { m.delete(k); } }; };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const user = { id: "u1" };

test("connect: consent link asks only for the hiring scope with PKCE, callback stores tokens once", async () => {
  const store = mem();
  const { url } = await nh.startConnect(store, user, { back: "/app?new=1" });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://nh.example/oauth/authorize");
  assert.equal(u.searchParams.get("scope"), "hiring");
  assert.equal(u.searchParams.get("client_id"), "https://tryprospectly.com/nexthustle-client.json");
  assert.equal(u.searchParams.get("redirect_uri"), "https://tryprospectly.com/api/nexthustle/callback");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  const state = u.searchParams.get("state");
  let sent;
  const fetchImpl = async (to, init) => { sent = { to, body: new URLSearchParams(init.body) }; return json({ access_token: "nha_x", refresh_token: "nhr_y", expires_in: 3600, scope: "hiring" }); };
  assert.equal(await nh.finishConnect(store, { code: "c1", state }, { fetchImpl }), "/app?new=1&nh=connected");
  assert.equal(sent.to, "https://nh.example/oauth/token");
  assert.equal(sent.body.get("grant_type"), "authorization_code");
  assert.ok(sent.body.get("code_verifier").length >= 43);
  assert.deepEqual(await nh.nhStatus(store, user), { connected: true, connectedAt: (await store.get("nh/u1")).connectedAt });
  assert.equal(await nh.finishConnect(store, { code: "c1", state }, { fetchImpl }), "/app?new=1&nh=expired", "state works once");
});

test("callback: cancelled and unknown states never store anything; back is a local path only", async () => {
  const store = mem();
  const { url } = await nh.startConnect(store, user, { back: "https://evil.example/" });
  const state = new URL(url).searchParams.get("state");
  assert.equal(await nh.finishConnect(store, { error: "access_denied", state }), "/app?new=1&nh=cancelled");
  assert.equal(await nh.finishConnect(store, { code: "x", state: "nope-nope-nope-nope-nope" }), "/app?new=1&nh=expired");
  assert.equal((await nh.nhStatus(store, user)).connected, false);
});

test("company jobs: refreshes an expired token, and a revoked grant disconnects", async () => {
  const store = mem();
  await store.setJSON("nh/u1", { access: "old", refresh: "r1", exp: Date.now() - 1000, connectedAt: 1 });
  const calls = [];
  const fetchImpl = async (to, init) => {
    calls.push(to);
    if (to.endsWith("/oauth/token")) return json({ access_token: "new", refresh_token: "r2", expires_in: 3600 });
    assert.equal(init.headers.Authorization, "Bearer new");
    return json({ companies: [{ id: "o1", name: "Acme", domain: "acme.com", total: 1, jobs: [{ id: "nh-1", title: "Analyst", company: "Acme", location: "Boston, MA", pay: { display: "$90k" }, featured: true, url: "https://nh.example/jobs/x" }] }] });
  };
  const out = await nh.companyJobs(store, user, { fetchImpl });
  assert.equal(out.companies[0].jobs[0].pay, "$90k");
  assert.equal((await store.get("nh/u1")).refresh, "r2");

  await store.setJSON("nh/u1", { access: "old", refresh: "r2", exp: Date.now() - 1000, connectedAt: 1 });
  const revoked = async () => json({ error: "invalid_grant" }, 400);
  assert.deepEqual(await nh.companyJobs(store, user, { fetchImpl: revoked }), { connected: false, companies: [] });
  assert.equal(await store.get("nh/u1"), null);
});

test("a job becomes importer text with title, company, pay and description", async () => {
  const fetchImpl = async (to) => (to.endsWith("/api/jobs/nh-1") ? json({ id: "nh-1", title: "Analyst", company: "Acme", location: "Boston, MA", workplace: "hybrid", pay: { display: "$90k–$110k" }, description: "Underwrite deals.", url: "https://nh.example/jobs/x" }) : json({}, 404));
  const p = await nh.jobPosting("nh-1", { fetchImpl });
  assert.match(p.text, /Job title: Analyst/);
  assert.match(p.text, /Pay: \$90k–\$110k/);
  assert.match(p.text, /Underwrite deals\./);
  await assert.rejects(nh.jobPosting("../../etc", { fetchImpl }), /Invalid job/);
  await assert.rejects(nh.jobPosting("gone", { fetchImpl }), /isn't live/);
});

test("the last company list is kept for an instant first paint, and cleared on disconnect", async () => {
  const store = mem();
  await store.setJSON("nh/u1", { access: "a", refresh: "r", exp: Date.now() + 3600e3, connectedAt: 1 });
  assert.equal(await nh.cachedCompanyJobs(store, user), null);
  const fetchImpl = async () => json({ companies: [{ id: "o1", name: "Acme", total: 1, jobs: [{ id: "nh-1", title: "Analyst" }] }] });
  await nh.companyJobs(store, user, { fetchImpl });
  const c = await nh.cachedCompanyJobs(store, user);
  assert.equal(c.cached, true);
  assert.equal(c.companies[0].jobs[0].title, "Analyst");
  await nh.disconnect(store, user);
  assert.equal(await nh.cachedCompanyJobs(store, user), null);
});

test("search sends title and company the way Next Hustle reads them", async () => {
  assert.equal(nh.searchQuery("product manager", "Stripe"), "product manager at stripe");
  assert.equal(nh.searchQuery("", "AT&T"), "at at&t");
  assert.equal(nh.searchQuery("analyst", ""), "analyst");
  assert.equal(nh.searchQuery("", "  <script> "), "at script");
  let asked;
  await nh.searchJobs("designer", { company: "Figma", fetchImpl: async (u) => { asked = new URL(u); return json({ total: 0, jobs: [] }); } });
  assert.equal(asked.searchParams.get("q"), "designer at figma");
});
