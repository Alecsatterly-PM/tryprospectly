import { test } from "node:test";
import assert from "node:assert";
const { mergeFullEnrich, mergePdlFresh, addContact } = await import("../lib/library.js");

test("FullEnrich fills gaps and hidden fields but never duplicates history", () => {
  const pdl = { id: "p", full_name: "jane doe", personal_emails: true, location_locality: true, skills: ["go"], experience: [{ title: { name: "swe" } }] };
  const fe = { contact_info: { personal_emails: [{ email: "A@b.com", status: "DELIVERABLE" }, { email: "bad@x.com", status: "INVALID" }], phones: [{ number: "+1 212 555 0100", line_type: "LANDLINE" }, { number: "+1 917 555 0199", line_type: "MOBILE" }] },
    profile: { headline: "Builder", location: { city: "Austin", region: "Texas", country: "United States" }, skills: ["Go", "Rust"], employment: { all: [{ title: "Other", company: { name: "X" } }] } } };
  const r = mergeFullEnrich(pdl, fe, 1);
  assert.deepEqual(r.personal_emails, ["a@b.com"]);
  assert.equal(r.mobile_phone, "+1 917 555 0199");
  assert.deepEqual(r.phone_numbers, ["+1 917 555 0199"]);
  assert.equal(r.location_locality, "austin");
  assert.equal(r.headline, "Builder");
  assert.deepEqual(r.skills, ["go", "rust"]);
  assert.equal(r.experience.length, 1, "PDL history kept, not merged with a second one");
  assert.equal(r.full_name, "jane doe", "existing values never overwritten");
});

test("FullEnrich history used only when PDL had none", () => {
  const r = mergeFullEnrich({ id: "p" }, { profile: { employment: { all: [{ title: "PM", company: { name: "Acme", domain: "acme.com" }, start_at: "2021-03-01T00:00:00Z", is_current: true }] }, educations: [{ school_name: "MIT", degree: "BS" }] } });
  assert.equal(r.experience[0].company.website, "acme.com");
  assert.equal(r.experience[0].start_date, "2021-03");
  assert.equal(r.education[0].school.name, "mit");
});

test("fresh PDL record keeps what other sources added", () => {
  const old = mergeFullEnrich({ id: "p", personal_emails: true, location_locality: true, _match: { tier: "t" } }, { contact_info: { personal_emails: [{ email: "a@b.com" }] }, profile: { location: { city: "Austin" } } }, 1);
  const r = mergePdlFresh(old, { id: "p", personal_emails: true, location_locality: true, job_title: "pm" }, 2);
  assert.deepEqual(r.personal_emails, ["a@b.com"]);
  assert.equal(r.location_locality, "austin");
  assert.equal(r.job_title, "pm");
  assert.equal(r._match.tier, "t");
  assert.ok(r._sources.fullenrich && r._sources.pdl);
});

test("addContact dedupes emails and numbers", () => {
  const r = addContact({ personal_emails: ["a@b.com"], phone_numbers: ["+1 (917) 555-0199"] }, { personalEmails: ["A@B.com", "c@d.com"], phones: ["+19175550199"] });
  assert.deepEqual(r.personal_emails, ["a@b.com", "c@d.com"]);
  assert.equal(r.phone_numbers.length, 1);
});
