import { test } from "node:test";
import assert from "node:assert/strict";
import { detectBoard } from "../lib/ats.js";

test("detectBoard recognizes ATS board and job links", () => {
  const cases = {
    "https://boards.greenhouse.io/stripe": ["greenhouse", "stripe"],
    "https://job-boards.greenhouse.io/acme/jobs/123": ["greenhouse", "acme"],
    '<script src="https://boards.greenhouse.io/embed/job_board/js?for=acmeco"></script>': ["greenhouse", "acmeco"],
    "jobs.lever.co/palantir/6ed76ce8": ["lever", "palantir"],
    "https://jobs.eu.lever.co/acme": ["lever", "acme"],
    "https://jobs.smartrecruiters.com/BoschGroup/744000163875847": ["smartrecruiters", "BoschGroup"],
    "https://careers.smartrecruiters.com/Visa": ["smartrecruiters", "Visa"],
    "https://jobs.ashbyhq.com/openai/abc": ["ashby", "openai"],
    "https://apply.workable.com/huggingface/": ["workable", "huggingface"],
    "https://acme.recruitee.com/o/engineer": ["recruitee", "acme"],
    "https://acme.wd5.myworkdayjobs.com/en-US/careers": ["workday", "acme"],
  };
  for (const [input, [ats, company]] of Object.entries(cases)) {
    assert.deepEqual(detectBoard(input), { ats, company }, input);
  }
  assert.equal(detectBoard("https://careers.acme.com/jobs"), null);
  assert.equal(detectBoard("acme"), null);
});

test("linkedInJobUrl normalizes LinkedIn job links", async () => {
  const { linkedInJobUrl } = await import("../lib/importer.js");
  assert.equal(linkedInJobUrl("https://www.linkedin.com/jobs/view/senior-pm-at-ibm-4472983957?trk=x"), "https://www.linkedin.com/jobs/view/4472983957/");
  assert.equal(linkedInJobUrl("https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4472983957"), "https://www.linkedin.com/jobs/view/4472983957/");
  assert.equal(linkedInJobUrl("https://boards.greenhouse.io/stripe"), null);
  assert.throws(() => linkedInJobUrl("https://www.linkedin.com/in/someone"), /isn't a job posting/);
});

test("requireUser: off without Supabase settings, rejects missing tokens when on", async () => {
  const { requireUser } = await import("../lib/auth.js");
  assert.equal(await requireUser("", () => undefined), null);
  const env = (k) => ({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" })[k];
  await assert.rejects(requireUser("", env), /sign in/i);
});

test("canSee: runs are private to their owner", async () => {
  const { canSee } = await import("../lib/runs.js");
  assert.equal(canSee({ user: null }, null), true);
  assert.equal(canSee({ user: { id: "a" } }, { id: "a" }), true);
  assert.equal(canSee({ user: { id: "a" } }, { id: "b" }), false);
  assert.equal(!!canSee({ user: { id: "a" } }, null), false);
});

test("user state is kept per account and merges updates", async () => {
  const { getUserState, patchUserState } = await import("../lib/user-state.js");
  const m = new Map();
  const store = { get: async (k) => m.get(k) ?? null, setJSON: async (k, v) => void m.set(k, v) };
  const a = { id: "a" }, b = { id: "b" };
  await patchUserState(store, a, { ats: { ats: "lever", company: "acme" }, draft: { title: "PM" }, evil: 1 });
  await patchUserState(store, a, { draft: null });
  const sa = await getUserState(store, a);
  assert.deepEqual(sa.ats, { ats: "lever", company: "acme" });
  assert.equal(sa.draft, undefined);
  assert.equal(sa.evil, undefined);
  assert.deepEqual(await getUserState(store, b), {});
});

test("accounts: charge once per candidate per account, never twice", async () => {
  process.env.STARTER_CREDITS = "5";
  const acc = await import("../lib/accounts.js");
  const m = new Map();
  const store = { get: async (k) => m.get(k) ?? null, setJSON: async (k, v) => void m.set(k, v), list: async ({ prefix = "" } = {}) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) };
  const user = { id: "u1", email: "r@example.com" };
  const item = (id) => ({ rank: 1, profile: { id, name: id, skills: [] }, contact: {}, evaluation: { fit_score: 80, verdict: "strong", headline: "" } });
  assert.equal(acc.balanceOf(await acc.getAccount(store, user)), 5);
  const r1 = await acc.recordSearch(store, user, { runId: "run-000001", job: { title: "PM" }, result: { shortlist: [item("a"), item("b")], stats: {} } });
  assert.equal(r1.charged, 2); assert.equal(r1.balance, 3);
  const r2 = await acc.recordSearch(store, user, { runId: "run-000002", job: { title: "PM 2" }, result: { shortlist: [item("b"), item("c")], stats: {} } });
  assert.equal(r2.charged, 1); assert.equal(r2.balance, 2);
  assert.equal((await acc.listCandidates(store, user)).length, 3);
  assert.equal((await acc.listProjects(store, user)).length, 2);
  assert.equal((await acc.getCandidate(store, user, "b")).projects.length, 2);
  const g = await acc.grantCredits(store, { email: "R@example.com", amount: 10 });
  assert.equal(g.balance, 12);
  assert.deepEqual([...(await acc.ownedIds(store, { id: "other" }))], []);
});

test("projects: searches for one job share a project; add with a note", async () => {
  const acc = await import("../lib/accounts.js");
  const m = new Map();
  const store = { get: async (k) => m.get(k) ?? null, setJSON: async (k, v) => void m.set(k, v), list: async () => ({ blobs: [] }) };
  const user = { id: "u2", email: "x@example.com" };
  const item = (id, score) => ({ rank: 1, profile: { id, name: id, skills: [] }, contact: {}, evaluation: { fit_score: score, verdict: "good", headline: "" } });
  const projectId = "proj-12345678";
  await acc.recordSearch(store, user, { runId: "run-a1b2c3d4", projectId, job: { title: "PM" }, result: { shortlist: [item("a", 70), item("b", 80)], stats: {} } });
  await acc.recordSearch(store, user, { runId: "run-e5f6g7h8", projectId, job: { title: "PM" }, result: { shortlist: [item("c", 75)], stats: {} } });
  assert.equal((await acc.listProjects(store, user)).length, 1);
  await acc.setShortlisted(store, user, { projectId, candidateId: "b", add: true, note: "Great fit" });
  const p = await acc.getProject(store, user, projectId);
  assert.equal(p.items.length, 3);
  assert.equal(p.searches, 2);
  assert.equal(p.shortlisted.b.note, "Great fit");
  assert.equal((await acc.listProjects(store, user))[0].shortlisted, 1);
  assert.equal((await acc.getCandidate(store, user, "b")).projects[0].note, "Great fit");
  await acc.setShortlisted(store, user, { projectId, candidateId: "b", add: false });
  assert.equal(Object.keys((await acc.getProject(store, user, projectId)).shortlisted).length, 0);
  await assert.rejects(acc.setShortlisted(store, user, { projectId, candidateId: "zzz", add: true }), /isn't in this project/);
});

test("billing webhooks grant credits once per payment", async () => {
  process.env.STRIPE_SECRET_KEY ||= "sk_test_dummy_for_unit_tests";
  const { handleEvent } = await import("../lib/billing.js");
  const acc = await import("../lib/accounts.js");
  const m = new Map();
  const store = { get: async (k) => m.get(k) ?? null, setJSON: async (k, v) => void m.set(k, v), list: async () => ({ blobs: [] }) };
  const user = { id: "buyer1", email: "buyer@example.com" };
  process.env.STARTER_CREDITS = "10";
  await acc.getAccount(store, user);
  const session = { id: "cs_test_1", mode: "payment", payment_status: "paid", client_reference_id: "buyer1", metadata: { prospectly_user_id: "buyer1", pack: "professional", credits: "100" } };
  await handleEvent({ type: "checkout.session.completed", data: { object: session } }, store);
  await handleEvent({ type: "checkout.session.completed", data: { object: session } }, store);
  assert.equal(acc.balanceOf(await acc.getAccount(store, user)), 110);
  // Unpaid (e.g. bank debit still pending) grants nothing until async success.
  const pending = { ...session, id: "cs_test_2", payment_status: "unpaid" };
  assert.ok((await handleEvent({ type: "checkout.session.completed", data: { object: pending } }, store)).ignored);
  await handleEvent({ type: "checkout.session.async_payment_succeeded", data: { object: { ...pending, payment_status: "paid" } } }, store);
  assert.equal(acc.balanceOf(await acc.getAccount(store, user)), 210);
  // Auto top-up charges: granted once (webhook + immediate grant share the same ref).
  const pi = { id: "pi_auto_1", metadata: { auto_topup: "true", prospectly_user_id: "buyer1", pack: "starter", credits: "25" } };
  await handleEvent({ type: "payment_intent.succeeded", data: { object: pi } }, store);
  await handleEvent({ type: "payment_intent.succeeded", data: { object: pi } }, store);
  assert.equal(acc.balanceOf(await acc.getAccount(store, user)), 235);
  // Checkout's own PaymentIntent isn't double-counted.
  assert.ok((await handleEvent({ type: "payment_intent.succeeded", data: { object: { id: "pi_checkout", metadata: { credits: "100", prospectly_user_id: "buyer1" } } } }, store)).ignored);
  // A failed auto top-up pauses it with the reason.
  const a0 = await acc.getAccount(store, user);
  await store.setJSON("a/buyer1", { ...a0, autoTopup: { enabled: true, pack: "starter", threshold: 10, paymentMethodId: "pm_x" } });
  await handleEvent({ type: "payment_intent.payment_failed", data: { object: { id: "pi_auto_2", metadata: pi.metadata, last_payment_error: { message: "Your card was declined." } } } }, store);
  const a1 = await acc.getAccount(store, user);
  assert.equal(a1.autoTopup.enabled, false);
  assert.equal(a1.autoTopup.lastError, "Your card was declined.");
  assert.equal(acc.balanceOf(a1), 235);
});

test("admin is limited to verified Next Hustle emails", async () => {
  const { isAdminEmail, requireAdmin } = await import("../lib/auth.js");
  const env = (k) => ({})[k];
  assert.equal(isAdminEmail("alec@nexthustle.com", env), true);
  assert.equal(isAdminEmail("Greg@NextHustle.com", env), true);
  assert.equal(isAdminEmail("someone@nexthustle.com", env), true); // anyone on the company domain
  assert.equal(isAdminEmail("alec@nexthustle.com.evil.io", env), false);
  assert.equal(isAdminEmail("alec@evilnexthustle.com", env), false);
  assert.equal(isAdminEmail("alec@mail.nexthustle.com", env), false);
  assert.equal(isAdminEmail("a@b@nexthustle.com", env), false);
  assert.equal(isAdminEmail("@nexthustle.com", env), false);
  assert.equal(isAdminEmail("alec@gmail.com", env), false);
  const custom = (k) => ({ ADMIN_EMAILS: "ops@nexthustle.com, alec@gmail.com" })[k];
  assert.equal(isAdminEmail("ops@nexthustle.com", custom), true);
  assert.equal(isAdminEmail("alec@gmail.com", custom), false); // must still be @nexthustle.com
  // With sign-in on, no token means no admin.
  const on = (k) => ({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" })[k];
  await assert.rejects(requireAdmin("", on), /sign in/i);
});
