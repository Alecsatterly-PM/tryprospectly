import { test } from "node:test";
import assert from "node:assert";
const { recordSearch, getAccount, applyCredits } = await import("../lib/accounts.js");
const { createShare, addFeedback } = await import("../lib/share.js");
const { logActivity, listActivity, unreadCount, markActivitySeen } = await import("../lib/activity.js");
const { setAlert, getAlert, listAlerts, claimDueAlerts, redeemToken, runAlert, WEEK_MS, alertEmail } = await import("../lib/alerts.js");

const mem = () => {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; },
    async setJSON(k, v) { m.set(k, structuredClone(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  };
};
const user = { id: "owner1", email: "owner@example.com" };
const PID = "proj-12345678";
const cand = (id, score = 80) => ({ profile: { id, name: `Person ${id}`, title: "PM", company: "Acme", experience: [], education: [] }, evaluation: { fit_score: score, verdict: "good", headline: "h", rationale: "r", strengths: [], gaps: [] }, contact: {} });
async function setup() {
  const store = mem();
  await getAccount(store, user);
  await applyCredits(store, user.id, { granted: 20, reason: "test" });
  await recordSearch(store, user, { runId: "run-12345678", projectId: PID, job: { title: "Senior PM", description: "Own payments" }, result: { shortlist: [cand("a"), cand("b")] } });
  return store;
}

test("recordSearch reports who is new to the job", async () => {
  const store = await setup();
  const out = await recordSearch(store, user, { runId: "run-87654321", projectId: PID, job: { title: "Senior PM", description: "x" }, result: { shortlist: [cand("a"), cand("c")] } });
  assert.deepEqual(out.addedIds, ["c"]);
});

test("feedback lands in Activity, folded per reviewer, and counts as unread until seen", async () => {
  const store = await setup();
  const { token } = await createShare(store, user, PID, "");
  await addFeedback(store, token, { candidateId: "a", vote: "yes", name: "Jordan", rid: "reviewer-1", comment: "Great" });
  await addFeedback(store, token, { candidateId: "b", vote: "no", name: "Jordan", rid: "reviewer-1" });
  await addFeedback(store, token, { candidateId: "a", vote: "maybe", name: "Sam", rid: "reviewer-2" });
  let a = await listActivity(store, user);
  assert.equal(a.items.length, 2, "one row per reviewer");
  const jordan = a.items.find((x) => x.name === "Jordan");
  assert.equal(jordan.people, 2);
  assert.deepEqual(jordan.votes, { yes: 1, maybe: 0, no: 1 });
  assert.equal(jordan.comments, 1);
  assert.equal(jordan.title, "Senior PM");
  assert.ok(!JSON.stringify(a).includes("reviewer-1"), "reviewer ids stay server side");
  assert.equal(a.unread, 2);
  await markActivitySeen(store, user, { now: Date.now() + 1 });
  assert.equal(await unreadCount(store, user), 0);
});

test("searches you ran yourself are logged but don't light the badge; alert runs do", async () => {
  const store = mem();
  await logActivity(store, user, { type: "search", projectId: PID, title: "PM", found: 10, added: 3, quiet: true });
  assert.equal(await unreadCount(store, user), 0);
  await logActivity(store, user, { type: "search", projectId: PID, title: "PM", found: 10, added: 3, auto: true });
  assert.equal(await unreadCount(store, user), 1);
  assert.equal((await listActivity(store, user)).items.length, 2);
  assert.equal(await logActivity(store, user, { type: "bogus" }), null);
});

test("alerts: on/off, weekly cap clamped, first run a week out", async () => {
  const store = await setup();
  const now = 1_000_000;
  let a = await setAlert(store, user, { projectId: PID, enabled: true, maxNew: 500 }, { now });
  assert.equal(a.enabled, true); assert.equal(a.maxNew, 25); assert.equal(a.nextRunAt, now + WEEK_MS);
  a = await setAlert(store, user, { projectId: PID, maxNew: 3 }, { now: now + 10 });
  assert.equal(a.maxNew, 3); assert.equal(a.nextRunAt, now + WEEK_MS, "changing the cap keeps the date");
  assert.deepEqual(Object.keys(await listAlerts(store, user)), [PID]);
  a = await setAlert(store, user, { projectId: PID, enabled: false });
  assert.equal(a.enabled, false); assert.equal(a.nextRunAt, null);
  assert.deepEqual(await listAlerts(store, user), {});
  await assert.rejects(setAlert(store, user, { projectId: "proj-nope1234", enabled: true }), /not found/);
  assert.equal((await getAlert(store, { id: "someone-else" }, PID)).enabled, false, "alerts are per user");
});

test("due alerts are claimed once, tokens work once", async () => {
  const store = await setup();
  const now = 5_000_000;
  await setAlert(store, user, { projectId: PID, enabled: true, maxNew: 5 }, { now });
  assert.equal((await claimDueAlerts(store, { now: now + 1000 })).length, 0, "not due yet");
  const due = now + WEEK_MS + 1;
  const claimed = await claimDueAlerts(store, { now: due });
  assert.equal(claimed.length, 1);
  assert.equal((await claimDueAlerts(store, { now: due + 1 })).length, 0, "not claimed twice");
  assert.deepEqual(await redeemToken(store, claimed[0].token, { now: due + 5 }), { uid: user.id, projectId: PID, at: due });
  assert.equal(await redeemToken(store, claimed[0].token, { now: due + 6 }), null, "one use");
  assert.equal(await redeemToken(store, "nope"), null);
});

test("alert run: capped by the weekly limit and balance, logged, emailed when someone's new", async () => {
  const store = await setup();
  await setAlert(store, user, { projectId: PID, enabled: true, maxNew: 5 });
  const runs = [], mails = [];
  const execute = async (r) => {
    runs.push(r);
    const account = await recordSearch(store, r.user, { runId: r.id, projectId: r.options.projectId, job: r.job, result: { shortlist: [cand("a"), cand("d"), cand("e")] } });
    await logActivity(store, r.user, { type: "search", projectId: PID, title: r.job.title, added: account.addedIds.length, charged: account.charged, auto: true });
    return { status: "done", account };
  };
  const out = await runAlert(store, { uid: user.id, projectId: PID }, { execute, send: async (m) => mails.push(m) });
  assert.equal(runs[0].options.maxNew, 5);
  assert.equal(runs[0].options.auto, true);
  assert.equal(runs[0].job.title, "Senior PM");
  assert.equal(out.added, 2); assert.equal(out.charged, 2);
  assert.equal(mails.length, 1); assert.equal(mails[0].to, user.email); assert.match(mails[0].subject, /2 new candidates for Senior PM/);
  const a = await getAlert(store, user, PID);
  assert.equal(a.last.added, 2);
  assert.equal((await listActivity(store, user)).unread, 1);
});

test("alert run with no credits is skipped and says so", async () => {
  const store = await setup();
  const acct = await getAccount(store, user);
  await applyCredits(store, user.id, { used: acct.granted - acct.used, reason: "drain" });
  await setAlert(store, user, { projectId: PID, enabled: true, maxNew: 5 });
  let ran = false;
  const out = await runAlert(store, { uid: user.id, projectId: PID }, { execute: async () => { ran = true; } });
  assert.equal(out.skipped, "no_credits"); assert.equal(ran, false);
  const items = (await listActivity(store, user)).items;
  assert.equal(items[0].type, "alert"); assert.equal(items[0].outcome, "no_credits");
});

test("alert email wording", () => {
  const m = alertEmail({ jobTitle: "Nurse <RN>", added: 1, charged: 0, url: "https://x/jobs?project=p" });
  assert.equal(m.subject, "1 new candidate for Nurse <RN>");
  assert.ok(m.html.includes("Nurse &lt;RN&gt;"));
  assert.match(m.text, /No credits used/);
});
