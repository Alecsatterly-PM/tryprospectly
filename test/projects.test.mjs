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
