// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { findClinicians, verifyLicense, toProfile, looksClinical, stateAbbr } from "../lib/npi.js";

const rec = (n, first, last, city, state, desc = "Nurse Practitioner", mailCity = null) => ({
  number: String(n), enumeration_type: "NPI-1",
  basic: { first_name: first, last_name: last, credential: "NP", status: "A", enumeration_date: "2015-04-01" },
  addresses: [{ address_purpose: "LOCATION", address_1: "1 MAIN ST", city, state, postal_code: "021150000", telephone_number: "617-555-0100" },
    { address_purpose: "MAILING", city: mailCity || city, state }],
  practiceLocations: [],
  taxonomies: [{ desc, primary: true, state, license: `L${n}` }],
});
const calls = [];
globalThis.fetch = async (url) => {
  const q = Object.fromEntries(new URL(url).searchParams);
  calls.push(q);
  let results = [];
  if (q.first_name === "Jordan") results = [rec(1, "JORDAN", "LEE", "BOSTON", "MA"), rec(2, "JORDAN", "LEE", "AUSTIN", "TX")];
  else if (q.city === "boston" && q.skip === "0") results = [rec(10, "ANA", "ABBOTT", "BOSTON", "MA"), rec(11, "BEN", "BAKER", "WORCESTER", "MA", "Nurse Practitioner", "BOSTON"), rec(12, "CY", "COLE", "BOSTON", "MA")];
  else if (q.city === "cambridge") results = [rec(20, "DEE", "DIAZ", "CAMBRIDGE", "MA")];
  return new Response(JSON.stringify({ result_count: results.length, results }));
};

const plan = { clinical: { taxonomies: ["Nurse Practitioner"] }, location: { remote_ok: false, locality: "boston", region: "massachusetts", country: "united states", radius: 10,
  nearby: [{ locality: "cambridge", region: "massachusetts", miles: 3 }, { locality: "worcester", region: "massachusetts", miles: 40 }] } };

test("finds licensed clinicians where they practise, not where their mail goes", async () => {
  const found = await findClinicians(plan, { limit: 10 });
  const ids = found.map((f) => f.r.number).sort();
  assert.deepEqual(ids, ["10", "12", "20"]);
  assert.ok(calls.some((c) => c.city === "boston" && c.skip === "200"), "pages past the first 200");
  assert.ok(!calls.some((c) => c.city === "worcester"), "outside the radius");
});

test("registry record becomes a profile with a license", () => {
  const p = toProfile(rec(10, "ANA", "ABBOTT", "BOSTON", "MA"));
  assert.equal(p.id, "npi-10"); assert.equal(p.full_name, "Ana Abbott"); assert.equal(p.location_region, "massachusetts"); assert.equal(p.location_name, "Boston, Massachusetts, United States");
  assert.equal(p._license.licenses[0].state, "MA"); assert.equal(p._license.practice.phone, "617-555-0100");
  assert.match(p._license.url, /provider-view\/10$/);
});

test("license badge only when one clinician matches in their state", async () => {
  assert.equal((await verifyLicense({ name: "Jordan Lee", location: "Boston, Massachusetts" }))?.npi, "1");
  assert.equal(await verifyLicense({ name: "Jordan Lee", location: "Denver, Colorado" }), null);
});

test("clinical check and state codes", () => {
  assert.ok(looksClinical({ title: "ICU Registered Nurse" }));
  assert.ok(looksClinical({ title: "Family Nurse Practitioner" }));
  assert.ok(!looksClinical({ title: "Senior Recruiter - Marketing", description: "Hire marketers" }));
  assert.equal(stateAbbr("massachusetts"), "MA"); assert.equal(stateAbbr("tx"), "TX");
});

test("practice site: the organization at their address, variants merged, unclear left blank", async () => {
  const { practiceSite } = await import("../lib/npi.js");
  const org = (name, addr, tax = "General Acute Care Hospital") => ({ number: "9", basic: { organization_name: name }, addresses: [{ address_purpose: "LOCATION", address_1: addr }], taxonomies: [{ desc: tax, primary: true }] });
  globalThis.fetch = async (url) => {
    const q = Object.fromEntries(new URL(url).searchParams);
    const results = q.postal_code === "02114"
      ? [org("MASSACHUSETTS GENERAL HOSPITAL", "55 FRUIT ST"), org("MASSACHUSETTS GENERAL HOSPITAL", "55 FRUIT STREET"), org("MGH PHARMACY", "55 FRUIT ST", "Pharmacy"), org("OTHER CLINIC", "60 FRUIT ST")]
      : [org("ALPHA HOSPITAL", "1 MAIN ST"), org("BETA HOSPITAL", "1 MAIN ST")];
    return new Response(JSON.stringify({ results }));
  };
  assert.equal(await practiceSite({ specialty: "Nurse Practitioner", practice: { address: "55 Fruit St, Suite 2", zip: "02114" } }), "Massachusetts General Hospital");
  assert.equal(await practiceSite({ specialty: "Nurse Practitioner", practice: { address: "1 Main Street", zip: "02999" } }), null);
});
