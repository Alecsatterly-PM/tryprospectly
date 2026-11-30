// Add to project works even when the page sends a stale project id.
import { test } from "node:test";
import assert from "node:assert";
const { recordSearch, setShortlisted, getProject } = await import("../lib/accounts.js");
const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); } }; };

test("stale project id falls back to the project the candidate was saved in", async () => {
  const store = mem(); const user = { id: "u1" };
  const shortlist = [{ profile: { id: "cand-1", name: "A B" }, evaluation: { fit_score: 80, verdict: "strong", headline: "" }, contact: {} }];
  const r = await recordSearch(store, user, { runId: "run-12345678", projectId: "proj-real-1234", job: { title: "PM" }, result: { shortlist } });
  assert.equal(r.projectId, "proj-real-1234");
  const out = await setShortlisted(store, user, { projectId: "proj-stale-999", candidateId: "cand-1", add: true, note: "great" });
  assert.equal(out.projectId, "proj-real-1234");
  const p = await getProject(store, user, "proj-real-1234");
  assert.equal(p.shortlisted["cand-1"].note, "great");
  await assert.rejects(setShortlisted(store, user, { projectId: "proj-stale-999", candidateId: "nobody", add: true }), /not found/i);
});

test("stages: legacy jobs read correctly, and recruiters move people through the pipeline", async () => {
  const store = mem(); const user = { id: "u2" };
  const mk = (id, s) => ({ profile: { id, name: id }, evaluation: { fit_score: s, verdict: "good", headline: "" }, contact: {} });
  await recordSearch(store, user, { runId: "run-abcdefgh", projectId: "proj-stages-1", job: { title: "RN" }, result: { shortlist: [mk("a", 90), mk("b", 80), mk("c", 70)] } });
  // A job saved before stages: someone "added" is Shortlisted, the rest Suggested.
  const raw = await store.get("p/u2/proj-stages-1");
  raw.shortlisted = { a: { addedAt: 1, note: "old note" } }; delete raw.stages; delete raw.notes;
  await store.setJSON("p/u2/proj-stages-1", raw);
  let p = await getProject(store, user, "proj-stages-1");
  assert.deepEqual(p.stages, { a: "shortlisted", b: "suggested", c: "suggested" });
  assert.equal(p.notes.a, "old note");

  // Shortlist button; then the recruiter marks them contacted (never automatic).
  let r = await setShortlisted(store, user, { projectId: "proj-stages-1", candidateId: "b", add: true });
  assert.equal(r.stage, "shortlisted");
  r = await setShortlisted(store, user, { projectId: "proj-stages-1", candidateId: "b", stage: "contacted" });
  assert.equal(r.stage, "contacted");
  // Saving a note keeps them where they are.
  r = await setShortlisted(store, user, { projectId: "proj-stages-1", candidateId: "b", add: true, note: "sent on LinkedIn" });
  assert.equal(r.stage, "contacted");
  r = await setShortlisted(store, user, { projectId: "proj-stages-1", candidateId: "c", stage: "passed" });
  assert.deepEqual(r.stageCounts, { suggested: 0, shortlisted: 1, contacted: 1, replied: 0, passed: 1 });
  // Passed people aren't shared with hiring managers; contacted people are.
  p = await getProject(store, user, "proj-stages-1");
  assert.ok(p.shortlisted.b && !p.shortlisted.c);
  assert.equal(p.notes.b, "sent on LinkedIn");
  await assert.rejects(setShortlisted(store, user, { projectId: "proj-stages-1", candidateId: "a", stage: "hired" }), /unknown stage/i);
});

test("add someone already unlocked to another job, free and unscored", async () => {
  const { addToProject } = await import("../lib/accounts.js");
  const store = mem(); const user = { id: "u3" };
  const mk = (id) => ({ profile: { id, name: id }, evaluation: { fit_score: 80, verdict: "good", headline: "" }, contact: { linkedin: "https://linkedin.com/in/x" } });
  await recordSearch(store, user, { runId: "run-11111111", projectId: "proj-first-1", job: { title: "RN" }, result: { shortlist: [mk("a")] } });
  await recordSearch(store, user, { runId: "run-22222222", projectId: "proj-other-2", job: { title: "LPN" }, result: { shortlist: [mk("b")] } });
  const r = await addToProject(store, user, { projectId: "proj-other-2", candidateId: "a" });
  assert.equal(r.stage, "shortlisted"); assert.ok(r.added);
  const p = await getProject(store, user, "proj-other-2");
  const item = p.items.find((x) => x.profile.id === "a");
  assert.equal(item.evaluation.fit_score, null);
  assert.equal(p.stages.a, "shortlisted");
  // Again: no duplicate, no change.
  assert.equal((await addToProject(store, user, { projectId: "proj-other-2", candidateId: "a" })).added, false);
  await assert.rejects(addToProject(store, user, { projectId: "proj-other-2", candidateId: "nobody" }), /isn't in your account/);
});

test("shortlist several people for another job in one go", async () => {
  const { addToProject, listCandidates } = await import("../lib/accounts.js");
  const store = mem(); const user = { id: "u4" };
  const mk = (id) => ({ profile: { id, name: id }, evaluation: { fit_score: 80, verdict: "good", headline: "" }, contact: {} });
  await recordSearch(store, user, { runId: "run-33333333", projectId: "proj-first-3", job: { title: "RN" }, result: { shortlist: [mk("a"), mk("b"), mk("c")] } });
  await recordSearch(store, user, { runId: "run-44444444", projectId: "proj-other-4", job: { title: "LPN" }, result: { shortlist: [mk("c")] } });
  const r = await addToProject(store, user, { projectId: "proj-other-4", candidateIds: ["a", "b", "c", "ghost"] });
  assert.equal(r.added, 2, "a and b are new to the job");
  assert.equal(r.shortlisted, 3, "c moves from Suggested to Shortlisted too");
  assert.equal(r.results.length, 3, "unknown ids are skipped");
  const p = await getProject(store, user, "proj-other-4");
  assert.deepEqual(["a", "b", "c"].map((id) => p.stages[id]), ["shortlisted", "shortlisted", "shortlisted"]);
  assert.equal(r.stageCounts.shortlisted, 3);
  const again = await addToProject(store, user, { projectId: "proj-other-4", candidateIds: ["a"] });
  assert.equal(again.already, 1); assert.equal(again.added, 0);
  const a = (await listCandidates(store, user)).find((c) => c.id === "a");
  assert.equal(a.projects, 2, "People list shows they're in two jobs");
});
