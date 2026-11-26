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
