// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { findTexasRNs, txToProfile, verifyTexasRN, employerName } from "../lib/rosters.js";

const row = (n, first, last, extra = {}) => ({
  license_number: String(n), first_name: first, last_name: last, license_status: "CURRENT (C)", lincense_expiration_date: "20280930",
  texas_license_issuance_date: "20150711", county_of_residence: "HARRIS", employment_status: "1 - EMPLOYED IN NRSG FULL TIME",
  primary_practice_setting: "1 - INPATIENT HOSPITAL CARE", primary_practice_position_type: "6 - STAFF NURSE/GENERAL DUTY",
  primary_specialty: "11 - INTENSIVE/CRITICAL CARE", current_advanced_practice_recognition: false, current_board_action: false,
  name_of_basic_nursing_school: "SAM HOUSTON STATE UNIVERSITY - BS", graduation_date_from_nursing_school: "20150501",
  place_of_employment: "HOUSTON METHODIST HOSPITAL 6565 FANNIN ST HOUSTON TX", gender: "F", ethnicity: "x", ...extra,
});
const seen = [];
globalThis.fetch = async (url) => {
  const q = Object.fromEntries(new URL(url).searchParams);
  seen.push(q);
  let rows = [];
  if (/upper\(first_name\) = 'JORDAN'/.test(q.$where || "")) rows = [row(7, "JORDAN", "LEE")];
  else if (/upper\(first_name\) = 'SAM'/.test(q.$where || "")) rows = [row(8, "SAM", "PARK"), row(9, "SAM", "PARK", { county_of_residence: "DALLAS" })];
  else if (/primary_specialty/.test(q.$where || "")) rows = [row(1, "ANA", "SOTO"), row(2, "BEN", "COX")];
  else rows = [row(2, "BEN", "COX"), row(3, "CY", "DIAZ")];
  return new Response(JSON.stringify(rows));
};

test("finds RNs in commute counties, specialty matches first, never asks for gender or ethnicity", async () => {
  const rows = await findTexasRNs({ counties: ["Harris", "Fort Bend County"], specialties: ["intensive/critical care"], limit: 3 });
  assert.deepEqual(rows.map((r) => r.license_number), ["1", "2", "3"]);
  assert.match(seen[0].$where, /county_of_residence in \('HARRIS','FORT BEND'\)/);
  assert.match(seen[0].$where, /current_board_action = false/);
  assert.ok(!/gender|ethnicity/.test(seen[0].$select));
});

test("roster row becomes a profile with employer, school and a current license", () => {
  const p = txToProfile(row(1, "ANA", "SOTO"));
  assert.equal(p.id, "txrn-1"); assert.equal(p.full_name, "Ana Soto");
  assert.equal(p.job_company_name, "Houston Methodist Hospital");
  assert.equal(p.job_title, "Registered Nurse, Staff Nurse");
  assert.equal(p.location_name, "Harris County, Texas, United States");
  assert.equal(p.education[0].school.name, "Sam Houston State University");
  assert.equal(p._license.status, "Current"); assert.equal(p._license.licenses[0].state, "TX");
  assert.ok(!("gender" in p) && !JSON.stringify(p).includes("ethnicity"));
});

test("Texas license badge only for a unique name match", async () => {
  assert.equal((await verifyTexasRN({ name: "Jordan Lee" }))?.licenses[0].number, "7");
  assert.equal(await verifyTexasRN({ name: "Sam Park" }), null);
  assert.equal((await verifyTexasRN({ name: "Sam Park", county: "Dallas" }))?.licenses[0].number, "9");
});

test("employer names", () => {
  assert.equal(employerName("PAM HEALTH 123 MAIN"), "PAM Health");
  assert.equal(employerName("AYA Healthcare 5930 Cornerstone Court"), "AYA Healthcare");
  assert.equal(employerName(""), null);
});
