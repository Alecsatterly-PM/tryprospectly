// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { effectiveWeights, scoreCandidate, DEFAULT_WEIGHTS, MUST_HAVE_PENALTY } from "../lib/scoring.js";

const all = (n) => ({ current_title: n, past_titles: n, location: n, skills: n, education: n, experience: n, industry: n });

test("default weights sum to 100 and rank current title above past titles, location next", () => {
  assert.equal(Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  const w = DEFAULT_WEIGHTS;
  assert.ok(w.current_title > w.location && w.location > w.past_titles && w.past_titles >= w.skills);
});

test("current title outweighs past titles", () => {
  const w = effectiveWeights();
  const nowMatch = scoreCandidate({ scores: { ...all(50), current_title: 100, past_titles: 0 }, meets_must_haves: true }, w);
  const pastMatch = scoreCandidate({ scores: { ...all(50), current_title: 0, past_titles: 100 }, meets_must_haves: true }, w);
  assert.ok(nowMatch.fit_score > pastMatch.fit_score);
});

test("location counts for on-site roles and is ignored for remote ones", () => {
  const near = { scores: { ...all(80), location: 100 }, meets_must_haves: true };
  const far = { scores: { ...all(80), location: 0 }, meets_must_haves: true };
  const onsite = effectiveWeights({}, false);
  assert.equal(scoreCandidate(near, onsite).fit_score - scoreCandidate(far, onsite).fit_score, 20);
  const remote = effectiveWeights({}, true);
  assert.equal(remote.location, 0);
  assert.equal(scoreCandidate(near, remote).fit_score, scoreCandidate(far, remote).fit_score);
  assert.ok(Math.abs(Object.values(remote).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test("missing a must-have costs a fixed penalty and verdict follows the score", () => {
  const w = effectiveWeights();
  const a = scoreCandidate({ scores: all(95), meets_must_haves: true }, w);
  const b = scoreCandidate({ scores: all(95), meets_must_haves: false }, w);
  assert.equal(a.fit_score, 95);
  assert.equal(a.verdict, "strong");
  assert.equal(b.fit_score, 95 - MUST_HAVE_PENALTY);
  assert.equal(b.verdict, "good");
});

test("custom weights are honored and bad values fall back safely", () => {
  const w = effectiveWeights({ current_title: 0, past_titles: 0, location: 0, skills: 100, education: 0, experience: 0, industry: 0 });
  assert.equal(scoreCandidate({ scores: { ...all(0), skills: 70 }, meets_must_haves: true }, w).fit_score, 70);
  const zero = effectiveWeights({ current_title: 0, past_titles: 0, location: 0, skills: 0, education: 0, experience: 0, industry: 0 });
  assert.equal(Math.round(zero.current_title * 100), 30, "all-zero weights fall back to defaults");
});
