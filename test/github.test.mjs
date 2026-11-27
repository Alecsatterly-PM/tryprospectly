import { test } from "node:test";
import assert from "node:assert";
const { githubLogin, activityLevel, summarize, githubActivity } = await import("../lib/github.js");

test("GitHub profile links -> username; other pages ignored", () => {
  assert.equal(githubLogin("https://github.com/matthewadowns"), "matthewadowns");
  assert.equal(githubLogin("github.com/Some-User/"), "Some-User");
  assert.equal(githubLogin("https://github.com/acme/repo"), null);
  assert.equal(githubLogin("https://github.com/orgs"), null);
  assert.equal(githubLogin("https://gitlab.com/x"), null);
});

test("activity levels", () => {
  assert.equal(activityLevel(800), "Very active");
  assert.equal(activityLevel(150), "Active");
  assert.equal(activityLevel(20), "Occasional");
  assert.equal(activityLevel(2), "Quiet");
  assert.equal(activityLevel(null), null);
});

test("summary: stars, languages, top repos by stars", () => {
  const s = summarize({ login: "x", url: "https://github.com/x", createdAt: "2015-03-01T00:00:00Z", followers: { totalCount: 9 },
    repositories: { totalCount: 3, nodes: [
      { name: "new", url: "u1", stargazerCount: 1, pushedAt: "2026-11-01", primaryLanguage: { name: "Go" } },
      { name: "popular", url: "u2", stargazerCount: 120, pushedAt: "2024-01-01", primaryLanguage: { name: "TypeScript" } },
      { name: "tool", url: "u3", stargazerCount: 4, pushedAt: "2025-06-01", primaryLanguage: { name: "Go" } }] },
    contributionsCollection: { contributionCalendar: { totalContributions: 512 } } });
  assert.equal(s.level, "Very active");
  assert.equal(s.stars, 125);
  assert.deepEqual(s.languages, ["Go", "TypeScript"]);
  assert.equal(s.top[0].name, "popular");
  assert.equal(s.lastPush, "2026-11-01");
  assert.equal(s.since, "2015");
  assert.deepEqual(summarize(null), { found: false });
});

test("no token or no link: nothing, no network", async () => {
  globalThis.fetch = () => { throw new Error("should not fetch"); };
  assert.equal(await githubActivity("https://github.com/x", null, ""), null);
  assert.equal(await githubActivity("https://linkedin.com/in/x", null, "t"), null);
});

test("cached for a week", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ data: { user: { login: "x", url: "u", repositories: { totalCount: 0, nodes: [] }, contributionsCollection: { contributionCalendar: { totalContributions: 3 } } } } }); };
  const m = new Map(); const cache = { async get(k) { return m.get(k) ?? null; }, async setJSON(k, v) { m.set(k, v); } };
  const a = await githubActivity("https://github.com/x", cache, "t");
  const b = await githubActivity("https://github.com/X", cache, "t");
  assert.equal(a.level, "Quiet"); assert.equal(b.login, "x"); assert.equal(calls, 1);
});
