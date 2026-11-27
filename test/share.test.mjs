import { test } from "node:test";
import assert from "node:assert";
const { recordSearch, setShortlisted } = await import("../lib/accounts.js");
const { createShare, shareStatus, revokeShare, reviewView, addFeedback, projectFeedback } = await import("../lib/share.js");
const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); } }; };
const user = { id: "owner1" };
const cand = (id, score) => ({ profile: { id, name: `Person ${id}`, title: "PM", company: "Acme", experience: [], education: [] }, evaluation: { fit_score: score, verdict: "good", headline: "h", rationale: "r", strengths: ["s"], gaps: ["g"] }, contact: { linkedin: "https://linkedin.com/in/x", personalEmails: ["secret@gmail.com"], phones: ["+1 555"] } });

async function setup() {
  const store = mem();
  await recordSearch(store, user, { runId: "run-12345678", projectId: "proj-12345678", job: { title: "Senior PM", description: "Own payments" }, result: { shortlist: [cand("a", 90), cand("b", 80), cand("c", 70)] } });
  return store;
}

test("link shows added candidates (else all results), never contact details", async () => {
  const store = await setup();
  const { token, url } = await createShare(store, user, "proj-12345678", "https://tryprospectly.com");
  assert.match(url, /^https:\/\/tryprospectly\.com\/review\/[A-Za-z0-9_-]{20,}$/);
  let v = await reviewView(store, token);
  assert.equal(v.scope, "results"); assert.equal(v.candidates.length, 3);
  await setShortlisted(store, user, { projectId: "proj-12345678", candidateId: "b", add: true, note: "private note" });
  v = await reviewView(store, token);
  assert.equal(v.scope, "added"); assert.deepEqual(v.candidates.map((c) => c.id), ["b"]);
  const json = JSON.stringify(v);
  assert.ok(!json.includes("secret@gmail.com") && !json.includes("+1 555") && !json.includes("private note"));
  assert.equal((await createShare(store, user, "proj-12345678", "x")).token, token, "same link while active");
});

test("votes and comments reach the recruiter; one entry per reviewer, changeable", async () => {
  const store = await setup();
  const { token } = await createShare(store, user, "proj-12345678", "");
  await addFeedback(store, token, { candidateId: "a", vote: "yes", name: "Jordan", rid: "reviewer-1", comment: "Great fit" });
  await addFeedback(store, token, { candidateId: "a", vote: "no", name: "Sam", rid: "reviewer-2" });
  await addFeedback(store, token, { candidateId: "a", vote: "maybe", name: "Jordan", rid: "reviewer-1" });
  const fb = await projectFeedback(store, user, "proj-12345678");
  assert.equal(fb.a.yes, 0); assert.equal(fb.a.maybe, 1); assert.equal(fb.a.no, 1);
  assert.equal(fb.a.comments.find((c) => c.name === "Jordan").comment, "Great fit", "comment kept when only the vote changes");
  await assert.rejects(addFeedback(store, token, { candidateId: "zzz", vote: "yes", name: "J", rid: "reviewer-1" }), /isn't on this list/);
  await assert.rejects(addFeedback(store, token, { candidateId: "a", vote: "yes", name: "", rid: "reviewer-1" }), /Add your name/);
});

test("turning the link off blocks it; a new one can be made", async () => {
  const store = await setup();
  const { token } = await createShare(store, user, "proj-12345678", "");
  await revokeShare(store, user, "proj-12345678");
  assert.equal((await shareStatus(store, user, "proj-12345678", "")).active, false);
  await assert.rejects(reviewView(store, token), /turned off/);
  const again = await createShare(store, user, "proj-12345678", "");
  assert.notEqual(again.token, token);
  await assert.rejects(reviewView(store, "bad"), /isn't valid/);
  await assert.rejects(createShare(store, { id: "someone-else" }, "proj-12345678", ""), /not found/);
});

test("reviewers see the recruiter's first name", async () => {
  const store = mem();
  await recordSearch(store, user, { runId: "run-12345678", projectId: "proj-12345678", job: { title: "PM" }, result: { shortlist: [cand("a", 90)] } });
  const { token } = await createShare(store, user, "proj-12345678", "", "Alec Satterly");
  assert.equal((await reviewView(store, token)).recruiter, "Alec");
  await createShare(store, { ...user, name: null }, "proj-12345678", "", "Alexandra Q");
  assert.equal((await reviewView(store, token)).recruiter, "Alexandra", "same link, name refreshed");
});
