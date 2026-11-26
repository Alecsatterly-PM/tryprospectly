// Contact lookup waterfall: PDL first, FullEnrich (background, ~1 min) as the backup.
import { test, beforeEach } from "node:test";
import assert from "node:assert";

process.env.PDL_API_KEY = "pdl-test";
process.env.FULLENRICH_API_KEY = "fe-test";
delete process.env.DEMO_MODE;
const { revealContact, fullEnrichContact } = await import("../lib/outreach.js");

const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); } }; };
const user = { id: "u1" };
let accounts, cache, calls, pdl, fe;

beforeEach(() => {
  accounts = mem(); cache = mem(); calls = [];
  accounts.m.set("a/u1", { granted: 5, used: 0, ledger: [] });
  accounts.m.set("c/u1/p1", { profile: { name: "Jane Q Doe", company: "Acme" }, contact: { linkedin: "https://linkedin.com/in/janedoe" } });
  pdl = { status: 200, data: { work_email: "jane@acme.com", personal_emails: true } }; // masked plan, work email only
  fe = { status: "IN_PROGRESS" };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body && JSON.parse(init.body) });
    if (String(url).includes("peopledatalabs")) return Response.json(pdl, { status: pdl.status });
    if (init.method === "POST") return Response.json({ enrichment_id: "enr-1" });
    if (fe.status === "IN_PROGRESS") return Response.json({ code: "error.enrichment.in_progress" }, { status: 400 });
    return Response.json({ status: fe.status, data: [{ contact_info: fe.info }] });
  };
});

const balance = () => { const a = accounts.m.get("a/u1"); return a.granted - a.used; };
const expireCheckWindow = () => { const x = cache.m.get("x/p1"); x.pending.checkedAt = 0; cache.m.set("x/p1", x); };

test("falls back to FullEnrich when PDL has no personal contact, charges once when found", async () => {
  let r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.pending, true);
  assert.equal(balance(), 5);
  const start = calls.find((c) => c.method === "POST");
  assert.deepEqual(start.body.data[0].enrich_fields, ["contact.personal_emails", "contact.phones"]);
  assert.equal(start.body.data[0].linkedin_url, "https://linkedin.com/in/janedoe");
  assert.equal(start.body.data[0].last_name, "Q Doe");

  // Asking again right away doesn't hit FullEnrich (throttled), and doesn't start a second lookup.
  const n = calls.length;
  r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.pending, true);
  assert.equal(calls.length, n);

  expireCheckWindow();
  r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.pending, true);

  fe = { status: "FINISHED", info: {
    most_probable_personal_email: { email: "Jane@Gmail.com", status: "DELIVERABLE" },
    personal_emails: [{ email: "jane@gmail.com", status: "DELIVERABLE" }, { email: "old@yahoo.com", status: "INVALID" }],
    phones: [{ number: "+1 212 555 0100", line_type: "LANDLINE", line_status: "ACTIVE" }, { number: "+1 917 555 0199", line_type: "MOBILE", line_status: "ACTIVE" }],
  } };
  expireCheckWindow();
  r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.found, true);
  assert.equal(r.charged, 1);
  assert.deepEqual(r.contact.personalEmails, ["jane@gmail.com"]);
  assert.deepEqual(r.contact.phones, ["+1 917 555 0199"]);
  assert.equal(balance(), 4);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
});

test("nothing found anywhere: no charge, work email still shown", async () => {
  await revealContact({ accounts, cache, user, candidateId: "p1" });
  fe = { status: "FINISHED", info: { personal_emails: [], phones: [] } };
  expireCheckWindow();
  const r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.found, false);
  assert.equal(r.charged, 0);
  assert.deepEqual(r.workEmails, ["jane@acme.com"]);
  assert.equal(balance(), 5);
});

test("PDL hit skips FullEnrich entirely", async () => {
  pdl = { status: 200, data: { personal_emails: ["jane@gmail.com"] } };
  const r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.found, true);
  assert.ok(!calls.some((c) => c.url.includes("fullenrich")));
});

test("FullEnrich failing surfaces a retryable error and no charge", async () => {
  pdl = { status: 404 };
  await revealContact({ accounts, cache, user, candidateId: "p1" });
  fe = { status: "CREDITS_INSUFFICIENT" };
  expireCheckWindow();
  await assert.rejects(revealContact({ accounts, cache, user, candidateId: "p1" }), /temporarily unavailable/);
  assert.equal(balance(), 5);
  // The next try starts fresh rather than waiting on the failed lookup.
  const r = await revealContact({ accounts, cache, user, candidateId: "p1" });
  assert.equal(r.pending, true);
});

test("parser keeps mobiles first and drops invalid emails", () => {
  const c = fullEnrichContact({ phones: [{ number: "1", line_type: "VOIP" }, { number: "2", line_type: "MOBILE", line_status: "INACTIVE" }, { number: "3", line_type: "MOBILE" }] });
  assert.deepEqual(c.phones, ["3", "1"]);
});
