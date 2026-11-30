// Contact unlocks: recruiter picks email / phone; pool first (free to us), then PDL, then FullEnrich.
import { test, beforeEach } from "node:test";
import assert from "node:assert";

process.env.PDL_API_KEY = "pdl-test";
process.env.PDL_INCLUDES_CONTACTS = "true";
process.env.FULLENRICH_API_KEY = "fe-test";
delete process.env.DEMO_MODE;
delete process.env.CONTACT_EMAIL_COST; delete process.env.CONTACT_PHONE_COST;
const { revealContact, fullEnrichContact, visibleContact } = await import("../lib/outreach.js");

const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); } }; };
const user = { id: "u1" };
let accounts, cache, profiles, calls, pdl, fe;
const reveal = (want) => revealContact({ accounts, cache, profiles, user, candidateId: "p1", want });

beforeEach(() => {
  accounts = mem(); cache = mem(); profiles = mem(); calls = [];
  accounts.m.set("a/u1", { granted: 10, used: 0, ledger: [] });
  accounts.m.set("c/u1/p1", { profile: { name: "Jane Q Doe", company: "Acme" }, contact: { linkedin: "https://linkedin.com/in/janedoe" } });
  accounts.m.set("c/u2/p1", { profile: { name: "Jane Q Doe", company: "Acme" }, contact: {} });
  accounts.m.set("a/u2", { granted: 10, used: 0, ledger: [] });
  pdl = { status: 200, data: { work_email: "jane@acme.com", personal_emails: true } }; // masked plan
  fe = { status: "IN_PROGRESS" };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body && JSON.parse(init.body) });
    if (String(url).includes("peopledatalabs")) return Response.json(pdl, { status: pdl.status });
    if (init.method === "POST") return Response.json({ enrichment_id: "enr-1" });
    if (fe.status === "IN_PROGRESS") return Response.json({ code: "error.enrichment.in_progress" }, { status: 400 });
    return Response.json({ status: fe.status, data: [{ contact_info: fe.info }] });
  };
});
const balance = (u = "u1") => { const a = accounts.m.get(`a/${u}`); return a.granted - a.used; };
const nudge = () => { const x = cache.m.get("x/p1"); x.pending.checkedAt = 0; cache.m.set("x/p1", x); };
const FE_BOTH = { status: "FINISHED", info: {
  personal_emails: [{ email: "Jane@Gmail.com", status: "DELIVERABLE" }, { email: "old@yahoo.com", status: "INVALID" }],
  phones: [{ number: "+1 212 555 0100", line_type: "LANDLINE" }, { number: "+1 917 555 0199", line_type: "MOBILE", line_status: "ACTIVE" }],
} };

test("both: falls back to FullEnrich, asks only for missing fields, charges email 1 + phone 3", async () => {
  let r = await reveal(["email", "phone"]);
  assert.equal(r.pending, true);
  const start = calls.find((c) => c.method === "POST");
  assert.deepEqual(start.body.data[0].enrich_fields, ["contact.personal_emails", "contact.phones"]);
  const n = calls.length;
  assert.equal((await reveal(["email", "phone"])).pending, true);
  assert.equal(calls.length, n, "throttled while pending");
  fe = FE_BOTH; nudge();
  r = await reveal(["email", "phone"]);
  assert.equal(r.charged, 4);
  assert.deepEqual(r.contact.personalEmails, ["jane@gmail.com"]);
  assert.deepEqual(r.contact.phones, ["+1 917 555 0199"]);
  assert.equal(balance(), 6);
  // Already unlocked: free.
  assert.equal((await reveal(["email", "phone"])).charged, 0);
});

test("email only: FullEnrich asked for email only; phone stays locked", async () => {
  await reveal(["email"]);
  assert.deepEqual(calls.find((c) => c.method === "POST").body.data[0].enrich_fields, ["contact.personal_emails"]);
  fe = { status: "FINISHED", info: { personal_emails: [{ email: "jane@gmail.com", status: "DELIVERABLE" }] } }; nudge();
  const r = await reveal(["email"]);
  assert.equal(r.charged, 1);
  assert.deepEqual(r.contact.phones, []);
  assert.equal(balance(), 9);
});

test("pool hit (a library profile has contacts): no outside calls, recruiter still charged", async () => {
  profiles.m.set("p/p1", { personal_emails: ["jane@gmail.com"], mobile_phone: "+1 917 555 0199" });
  const r = await reveal(["email", "phone"]);
  assert.equal(r.charged, 4);
  assert.equal(calls.length, 0);
});

test("second recruiter reuses the shared cache: no outside calls, still charged", async () => {
  await reveal(["email", "phone"]); fe = FE_BOTH; nudge(); await reveal(["email", "phone"]);
  const before = calls.length;
  const r = await revealContact({ accounts, cache, profiles, user: { id: "u2" }, candidateId: "p1", want: ["phone"] });
  assert.equal(r.charged, 3);
  assert.equal(calls.length, before);
  assert.deepEqual(r.contact.personalEmails, []);
  assert.equal(balance("u2"), 7);
});

test("only email found: charged for email only, phone marked not found", async () => {
  await reveal(["email", "phone"]);
  fe = { status: "FINISHED", info: { personal_emails: [{ email: "jane@gmail.com", status: "DELIVERABLE" }], phones: [] } }; nudge();
  const r = await reveal(["email", "phone"]);
  assert.equal(r.charged, 1);
  assert.deepEqual(r.missing, ["phone"]);
  assert.ok(r.contact.notFound.phone);
});

test("nothing found: no charge, work email still shown", async () => {
  await reveal(["email", "phone"]);
  fe = { status: "FINISHED", info: {} }; nudge();
  const r = await reveal(["email", "phone"]);
  assert.equal(r.charged, 0);
  assert.deepEqual(r.contact.workEmails, ["jane@acme.com"]);
  assert.equal(balance(), 10);
});

test("not enough credits for what was picked", async () => {
  accounts.m.set("a/u1", { granted: 3, used: 0, ledger: [] });
  await assert.rejects(reveal(["email", "phone"]), /need 4 credits/);
  assert.equal(calls.length, 0);
});

test("FullEnrich failing: retryable error, no charge, next try starts fresh", async () => {
  pdl = { status: 404 };
  await reveal(["email"]);
  fe = { status: "CREDITS_INSUFFICIENT" }; nudge();
  await assert.rejects(reveal(["email"]), /temporarily unavailable/);
  assert.equal(balance(), 10);
  assert.equal((await reveal(["email"])).pending, true);
});

test("PDL isn't paid again when the library copy already shows no hidden contact fields", async () => {
  profiles.m.set("p/p1", { work_email: "jane@acme.com" }); // unmasked, just no personal contact
  await reveal(["email"]);
  assert.ok(!calls.some((c) => c.url.includes("peopledatalabs")));
  assert.ok(calls.some((c) => c.url.includes("fullenrich")));
});

test("PDL enrich is off unless the plan includes contacts", async () => {
  delete process.env.PDL_INCLUDES_CONTACTS;
  try {
    await reveal(["email"]);
    assert.ok(!calls.some((c) => c.url.includes("peopledatalabs")));
  } finally { process.env.PDL_INCLUDES_CONTACTS = "true"; }
});

test("older entries that unlocked everything keep it", () => {
  const v = visibleContact({ contactRevealed: 1, contact: { personalEmails: ["a@b.com"], phones: ["1"] } });
  assert.deepEqual(v.personalEmails, ["a@b.com"]);
  assert.deepEqual(v.phones, ["1"]);
});

test("parser keeps mobiles first and drops landlines, inactive and invalid", () => {
  const c = fullEnrichContact({ phones: [{ number: "1", line_type: "VOIP" }, { number: "2", line_type: "MOBILE", line_status: "INACTIVE" }, { number: "3", line_type: "MOBILE" }] });
  assert.deepEqual(c.phones, ["3", "1"]);
});

test("one record per person: PDL refresh and FullEnrich both merge into the library record, no copies", async () => {
  profiles.m.set("p/p1", { id: "p1", full_name: "Jane Q Doe", personal_emails: true, location_locality: true, _match: { tier: "Exact titles" } });
  pdl = { status: 200, data: { id: "p1", full_name: "Jane Q Doe", skills: ["go"], interests: ["chess"], personal_emails: true, location_locality: true, work_email: "jane@acme.com" } };
  await reveal(["email", "phone"]);
  let rec = profiles.m.get("p/p1");
  assert.deepEqual(rec.interests, ["chess"], "fresh PDL fields kept");
  assert.equal(rec._match.tier, "Exact titles");
  fe = { status: "FINISHED", info: { personal_emails: [{ email: "jane@gmail.com", status: "DELIVERABLE" }], phones: [{ number: "+1 917 555 0199", line_type: "MOBILE" }] } };
  nudge();
  const r = await reveal(["email", "phone"]);
  assert.equal(r.charged, 4);
  rec = profiles.m.get("p/p1");
  assert.deepEqual(rec.personal_emails, ["jane@gmail.com"], "contact merged into the record");
  assert.equal(rec.mobile_phone, "+1 917 555 0199");
  assert.ok(rec._sources.fullenrich && rec._sources.pdl);
  assert.deepEqual([...profiles.m.keys()], ["p/p1"], "no archived versions or copies");
  const state = cache.m.get("x/p1");
  assert.equal(state.personalEmails, undefined, "cache keeps lookup state only");
  assert.ok(state.checked.email && state.checked.phone);

  // Another recruiter: served from the library record, no outside calls, still charged.
  const before = calls.length;
  const r2 = await revealContact({ accounts, cache, profiles, user: { id: "u2" }, candidateId: "p1", want: ["email", "phone"] });
  assert.equal(r2.charged, 4);
  assert.equal(calls.length, before);
  assert.deepEqual(r2.contact.personalEmails, ["jane@gmail.com"]);
});

test("LinkedIn notes are cut to fit 300 characters, keeping the ask and sign-off", async () => {
  const { fitLinkedIn, LI_MAX } = await import("../lib/outreach.js");
  const long = "Hi Jonathan, your path at Franklin Street Properties caught my eye, moving from property accounting into real estate analysis. That mix of numbers and portfolio oversight is a strong match. The role is an Investment Analyst at CBRE Investment Management in Boston, underwriting JVs, co-investments and funds with operating partners. Pay is $120k-$130k plus bonus. Open to a 15-minute call this week? Alec";
  const out = fitLinkedIn(long, "Alec");
  assert.ok(out.length <= LI_MAX, `${out.length} chars`);
  assert.ok(out.startsWith("Hi Jonathan"));
  assert.ok(out.endsWith("Open to a 15-minute call this week? Alec"));
  assert.equal(fitLinkedIn("Short note. Alec", "Alec"), "Short note. Alec");
});
