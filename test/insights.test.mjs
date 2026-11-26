// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { profileStats } from "../lib/insights.js";

const yearsAgo = (y) => { const d = new Date(Date.now() - y * 365.25 * 864e5); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const person = (company, startYearsAgo, { past = [], skills = [], degree = "bachelors", level = "director", firstJobYearsAgo = 12 } = {}) => ({
  job_company_name: company, job_company_industry: "computer software", job_start_date: yearsAgo(startYearsAgo),
  job_title_levels: [level], skills,
  location_locality: true, _match: { location: { label: "Within 20 mi of Lansdale" } },
  experience: [
    { is_primary: true, company: { name: company }, start_date: yearsAgo(startYearsAgo) },
    ...past.map((p, i) => ({ company: { name: p }, start_date: yearsAgo(firstJobYearsAgo - i * 2), end_date: yearsAgo(firstJobYearsAgo - i * 2 - 2) })),
  ],
  education: [{ school: { name: "state university" }, degrees: [degree] }],
});

test("aggregates employers, past employers, tenure, experience and education from unlocked profiles", () => {
  const s = profileStats([
    person("Phenom", 1, { past: ["SmartRecruiters", "Workday"], skills: ["Agile", "Product Strategy"] }),
    person("Phenom", 5, { past: ["SmartRecruiters"], skills: ["agile"], degree: "MBA" }),
    person("Workday", 3, { past: ["Phenom"], skills: ["SQL"], degree: "master of science" }),
  ]);
  assert.equal(s.sampleSize, 3);
  assert.deepEqual(s.employers[0], { name: "Phenom", count: 2, share: 2 / 3 });
  assert.equal(s.pastEmployers[0].name, "SmartRecruiters");
  assert.equal(s.pastEmployers[0].count, 2);
  assert.ok(!s.pastEmployers.some((p) => p.name === "Phenom" && p.count > 1), "current employer isn't counted as past for the same person");
  assert.equal(s.skills[0].name, "Agile");
  assert.equal(s.skills[0].count, 2, "skills de-duplicated per person, case-insensitive");
  assert.equal(Math.round(s.tenure.medianCurrentYears), 3);
  assert.equal(Math.round(s.tenure.fourPlusShare * 3), 1);
  assert.equal(Math.round(s.experience.medianYears), 12);
  assert.deepEqual(s.education.map((e) => e.name), ["MBA", "Master's", "Bachelor's"]);
  assert.equal(s.locations[0].name, "Within 20 mi of Lansdale");
});

test("empty sample is safe", () => {
  const s = profileStats([]);
  assert.equal(s.sampleSize, 0);
  assert.equal(s.tenure.medianCurrentYears, null);
  assert.deepEqual(s.employers, []);
});
