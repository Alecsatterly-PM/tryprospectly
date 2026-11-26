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
