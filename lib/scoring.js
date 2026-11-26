// Weighted fit scoring.
//
// Claude grades each candidate 0-100 on every criterion separately; this file turns
// those grades into one score using explicit weights, so the ranking is predictable
// and the business owner can tune what matters.

export const CRITERIA = [
  { key: "current_title", label: "Current title", help: "How closely their current job matches this role" },
  { key: "location", label: "Location", help: "Lives in or near the job location (ignored for remote roles)" },
  { key: "past_titles", label: "Past titles", help: "Relevant roles earlier in their career" },
  { key: "skills", label: "Skills", help: "Must-have and nice-to-have skills" },
  { key: "education", label: "Education", help: "Degree and field relevant to the role" },
  { key: "experience", label: "Experience level", help: "Years and seniority vs. what the role needs" },
  { key: "industry", label: "Industry", help: "Relevant industry or company context" },
];

export const DEFAULT_WEIGHTS = {
  current_title: 30,
  location: 20,
  past_titles: 15,
  skills: 10,
  education: 10,
  experience: 10,
  industry: 5,
};

// Points taken off when a candidate doesn't meet the must-haves.
export const MUST_HAVE_PENALTY = 15;

// Clean user-supplied weights and turn them into fractions that sum to 1.
// Location carries no weight for remote roles.
export function effectiveWeights(weights = {}, remote = false) {
  const w = {};
  for (const { key } of CRITERIA) {
    const v = Number(weights[key] ?? DEFAULT_WEIGHTS[key]);
    w[key] = Number.isFinite(v) && v > 0 ? Math.min(v, 100) : 0;
  }
  if (remote) w.location = 0;
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  if (!total) return effectiveWeights(DEFAULT_WEIGHTS, remote);
  for (const k in w) w[k] = w[k] / total;
  return w;
}

export function verdictFor(score) {
  return score >= 90 ? "strong" : score >= 75 ? "good" : score >= 55 ? "possible" : "weak";
}

// Combine per-criterion grades into the final fit score, with a breakdown for the UI.
export function scoreCandidate(evaluation, weights) {
  const breakdown = CRITERIA.map(({ key, label }) => {
    const grade = clamp(evaluation.scores?.[key]);
    const weight = weights[key] || 0;
    return { key, label, grade, weight: Math.round(weight * 100), points: grade * weight };
  });
  const raw = breakdown.reduce((a, b) => a + b.points, 0);
  const penalty = evaluation.meets_must_haves ? 0 : MUST_HAVE_PENALTY;
  const fit_score = Math.max(0, Math.round(raw - penalty));
  return { ...evaluation, fit_score, verdict: verdictFor(fit_score), breakdown, penalty };
}

const clamp = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
