import { test } from "node:test";
import assert from "node:assert";
const { recordSearch, setShortlisted, listProjects, getProjectWithFeedback } = await import("../lib/accounts.js");
const { createShare, addFeedback } = await import("../lib/share.js");
const { buildCalibration } = await import("../lib/calibration.js");
const { sendFeedbackDigests, digestEmail } = await import("../lib/notify.js");
const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); },
  async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; } }; };
const user = { id: "owner1", email: "rec@agency.com" };
const cand = (id, title, company) => ({ profile: { id, name: `Person ${id}`, title, company, years_experience: 8, skills: ["payments", "b2b"], experience: [{ title, company }, { title: "PM", company: "Old Co" }], education: [] }, evaluation: { fit_score: 80, verdict: "good", headline: "", rationale: "", strengths: [], gaps: [] }, contact: {} });

async function setup() {
  const store = mem();
  store.m.set("a/owner1", { userId: "owner1", email: "rec@agency.com", granted: 10, used: 0, ledger: [] });
  await recordSearch(store, user, { runId: "run-12345678", projectId: "proj-12345678", job: { title: "Senior PM" }, result: { shortlist: [cand("a", "Senior PM", "Stripe"), cand("b", "Marketing Lead", "Acme"), cand("c", "PM", "Box")] } });
  const { token } = await createShare(store, user, "proj-12345678", "");
  return { store, token };
}

test("team votes and recruiter picks become scoring examples for the next search", async () => {
  const { store, token } = await setup();
  assert.equal((await buildCalibration(store, user, "proj-12345678")).text, "");
  await addFeedback(store, token, { candidateId: "a", vote: "yes", name: "Jordan", rid: "reviewer-1", comment: "payments depth is exactly it" });
  await addFeedback(store, token, { candidateId: "b", vote: "no", name: "Jordan", rid: "reviewer-1", comment: "not a product person" });
  await setShortlisted(store, user, { projectId: "proj-12345678", candidateId: "c", add: true, note: "great B2B background" });
  const cal = await buildCalibration(store, user, "proj-12345678");
  assert.equal(cal.yes, 2); assert.equal(cal.no, 1);
  assert.match(cal.text, /Wanted:[\s\S]*Senior PM at Stripe[\s\S]*payments depth is exactly it/);
  assert.match(cal.text, /added by the recruiter: "great B2B background"/);
  assert.match(cal.text, /Not a fit:[\s\S]*Marketing Lead at Acme[\s\S]*not a product person/);
  assert.match(cal.text, /protected/);
  assert.ok(!cal.text.includes("Person a"), "no names in the prompt");
});

test("new feedback shows on the job until the recruiter opens it", async () => {
  const { store, token } = await setup();
  await addFeedback(store, token, { candidateId: "a", vote: "yes", name: "Jordan", rid: "reviewer-1" });
  await addFeedback(store, token, { candidateId: "b", vote: "maybe", name: "Sam", rid: "reviewer-2" });
  assert.equal((await listProjects(store, user))[0].newFeedback, 2);
  const p = await getProjectWithFeedback(store, user, "proj-12345678");
  assert.equal(p.newFeedback, 2);
  assert.equal((await listProjects(store, user))[0].newFeedback, 0);
});

test("one digest email after the reviewer goes quiet, only new feedback, retried on failure", async () => {
  const { store, token } = await setup();
  await addFeedback(store, token, { candidateId: "a", vote: "yes", name: "Jordan", rid: "reviewer-1", comment: "love it" });
  await addFeedback(store, token, { candidateId: "c", vote: "maybe", name: "Jordan", rid: "reviewer-1" });
  const sent = [];
  const send = async (m) => { sent.push(m); return true; };
  assert.equal((await sendFeedbackDigests(store, { send, now: Date.now() })).length, 0, "waits while they're still reviewing");
  const later = Date.now() + 6 * 60e3;
  await sendFeedbackDigests(store, { send, now: later });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "rec@agency.com");
  assert.equal(sent[0].subject, "Jordan reviewed 2 candidates for Senior PM");
  assert.match(sent[0].html, /love it/);
  assert.match(sent[0].html, /\/jobs\?project=proj-12345678/);
  assert.equal((await sendFeedbackDigests(store, { send, now: later + 60e3 })).length, 0, "nothing new, nothing sent");
  // A failed send is retried next time.
  await new Promise((r) => setTimeout(r, 5));
  await addFeedback(store, token, { candidateId: "b", vote: "no", name: "Sam", rid: "reviewer-2" });
  const t2 = Date.now() + 20 * 60e3;
  await sendFeedbackDigests(store, { send: async () => { throw new Error("down"); }, now: t2 });
  await sendFeedbackDigests(store, { send, now: t2 + 60e3 });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].subject, "Sam reviewed 1 candidate for Senior PM");
});

test("digest wording with several reviewers", () => {
  const m = digestEmail({ jobTitle: "PM", url: "u", entries: [{ candidate: "A", name: "Jo", vote: "yes" }, { candidate: "B", name: "Sam", vote: "no" }, { candidate: "A", name: "Ana", vote: "yes" }] });
  assert.equal(m.subject, "Jo, Sam and Ana reviewed 2 candidates for PM");
  assert.match(m.text, /2 Yes, 1 No/);
});
