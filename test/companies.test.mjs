// Company directory: learned from PDL records during searches, used to fill logos everywhere.
import { test } from "node:test";
import assert from "node:assert";
const { createCompanyDirectory, hiringCompanyOf, normCo, domainFromPosting } = await import("../lib/companies.js");
const { recordSearch, listProjects } = await import("../lib/accounts.js");
const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); } }; };

const raw = (company, site, past = []) => ({ job_company_name: company, job_company_website: site, experience: past.map(([n, w]) => ({ company: { name: n, website: w } })), education: [{ school: { name: "Stanford University", website: "https://www.stanford.edu" } }] });

test("learns name -> website and fills gaps, picking the most common website", async () => {
  const dir = createCompanyDirectory(mem());
  await dir.learn([raw("Mercury", "mercury.com"), raw("Mercury", "mercury.com"), raw("Mercury", "mercurycards.com"), raw("Box, Inc.", "https://www.box.com/about")]);
  const p = { company: "Box", experience: [{ company: "Mercury" }, { company: "Unknown Startup" }], education: [{ school: "Stanford University" }] };
  await dir.fill(p);
  assert.equal(p.company_domain, "box.com");
  assert.equal(p.experience[0].company_domain, "mercury.com");
  assert.equal(p.experience[1].company_domain, null);
  assert.equal(p.education[0].school_domain, "stanford.edu");
});

test("keeps websites a record already has", async () => {
  const dir = createCompanyDirectory(mem());
  await dir.learn([raw("Mercury", "mercury.com")]);
  const p = { company: "Mercury", company_domain: "mercury.co.nz", experience: [], education: [] };
  await dir.fill(p);
  assert.equal(p.company_domain, "mercury.co.nz");
});

test("hiring company from the job, and job cards get its website", async () => {
  assert.equal(hiringCompanyOf({ sourceKind: "From Mercury on Greenhouse" }), "Mercury");
  assert.equal(hiringCompanyOf({ hiringCompany: "Ramp", sourceKind: "From X on Y" }), "Ramp");
  assert.equal(hiringCompanyOf({ sourceKind: "Job link" }), null);
  assert.equal(normCo("Rapid (Acquired by Nokia), Inc."), "rapid");
  const store = mem(); const dirStore = mem(); const dir = createCompanyDirectory(dirStore);
  await dir.learn([raw("Mercury", "mercury.com")]);
  const shortlist = [{ profile: { id: "c1", name: "A" }, evaluation: { fit_score: 80, verdict: "good", headline: "" }, contact: {} }];
  await recordSearch(store, { id: "u" }, { runId: "run-12345678", projectId: "proj-12345678", job: { title: "PMM", sourceKind: "From Mercury on Greenhouse" }, result: { shortlist } });
  const [card] = await listProjects(store, { id: "u" }, dir);
  assert.equal(card.company, "Mercury");
  assert.equal(card.company_domain, "mercury.com");
});

test("posting link gives the website only when it's on the company's own site", () => {
  assert.equal(domainFromPosting("https://stripe.com/jobs/search?gh_jid=8172510"), "stripe.com");
  assert.equal(domainFromPosting("https://job-boards.greenhouse.io/mercury/jobs/6235209004"), null);
  assert.equal(domainFromPosting("https://www.linkedin.com/jobs/view/123"), null);
  assert.equal(domainFromPosting("https://jobs.lever.co/acme/1"), null);
});

test("career path: previous employers, newest first, no repeats or current company", async () => {
  const { careerPath } = await import("../lib/accounts.js");
  const p = { company: "Dropbox", experience: [{ company: "Dropbox" }, { company: "Udacity", company_domain: "udacity.com" }, { company: "Reforge" }, { company: "Udacity" }, { company: "A" }, { company: "B" }, { company: "C" }] };
  assert.deepEqual(careerPath(p), [{ c: "Udacity", d: "udacity.com" }, { c: "Reforge", d: null }, { c: "A", d: null }, { c: "B", d: null }]);
  assert.deepEqual(careerPath({}), []);
});
