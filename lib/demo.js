// DEMO_MODE=true: fully offline run with clearly fake, generated candidates.
// Lets you try the UI without spending PDL credits or Claude tokens.

const FIRST = ["Avery", "Jordan", "Riley", "Morgan", "Casey", "Quinn", "Taylor", "Rowan", "Skyler", "Emerson", "Hayden", "Parker", "Reese", "Dakota", "Finley", "Sage", "Blake", "Cameron", "Drew", "Elliot"];
const LAST = ["Sample", "Example", "Placeholder", "Demo", "Testcase", "Mockley", "Fakeworth", "Synth", "Draftly", "Prototype"];
const COMPANIES = ["Acme Analytics", "Globex Cloud", "Initech", "Umbrella Health", "Stark Logistics", "Wayne Fintech", "Hooli", "Vandelay Industries", "Soylent Foods", "Cyberdyne Systems"];
const SCHOOLS = ["State University", "Tech Institute", "City College", "Northern University"];

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function plan(job) {
  const t = job.title.toLowerCase();
  const words = t.split(/\s+/).filter((w) => w.length > 2);
  const skills = (job.mustHaves || "").toLowerCase().split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const nice = (job.niceToHaves || "").toLowerCase().split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const [city, region] = (job.location || "").toLowerCase().split(",").map((s) => s.trim());
  return {
    role_summary: `(Demo) Looking for a ${job.title}${job.location ? ` in ${job.location}` : ""}.`,
    title_variants: [t, `senior ${t}`, `lead ${t}`, `${t} ii`],
    title_keywords: words.slice(-2),
    seniority_levels: ["senior", "manager"],
    must_have_skills: skills,
    nice_to_have_skills: nice,
    industries: [],
    min_years_experience: 4,
    max_years_experience: null,
    location: { remote_ok: !!job.remote, locality: city || null, metro: null, region: region || null, country: "united states",
      nearby: city ? [{ locality: city, region: region || "", miles: 0 }] : [] },
    exclude_titles: ["intern"],
    exclude_companies: [],
    evaluation_criteria: ["Current title closely matches the role", "Covers the must-have skills", "Right seniority", "Located in or near the target location", "Relevant industry background"],
    explanation: "DEMO MODE: no APIs were called. This plan and every candidate below are generated sample data so you can preview the interface.",
  };
}

export function search(tier, need, existing) {
  const out = [];
  const start = existing.size;
  const n = Math.min(need, tier.broad ? 20 : 30);
  for (let i = 0; i < n; i++) {
    const k = start + i;
    const r = rng(k + 7);
    const pick = (a) => a[Math.floor(r() * a.length)];
    const first = FIRST[k % FIRST.length];
    const last = pick(LAST);
    const company = pick(COMPANIES);
    const yrs = 2 + Math.floor(r() * 16);
    out.push({
      id: `demo-${k}`,
      full_name: `${first} ${last}`,
      job_title: tier._title || (r() > 0.3 ? "Senior Software Engineer" : "Engineering Manager"),
      job_company_name: company,
      job_company_industry: "computer software",
      job_company_size: pick(["51-200", "201-500", "1001-5000"]),
      job_start_date: `${2026 - Math.floor(r() * 5)}-0${1 + Math.floor(r() * 8)}`,
      job_title_levels: [pick(["senior", "manager", "entry"])],
      location_name: pick(["Austin, Texas, United States", "Dallas, Texas, United States", "Denver, Colorado, United States"]),
      inferred_years_experience: yrs,
      summary: "Generated demo profile. Not a real person.",
      skills: ["python", "go", "aws", "kubernetes", "postgresql", "react", "sql", "leadership"].filter(() => r() > 0.4),
      experience: [
        { title: { name: "Senior Software Engineer" }, company: { name: company, size: "201-500", industry: "computer software" }, start_date: "2022-03", is_primary: true, summary: "Owned services end to end." },
        { title: { name: "Software Engineer" }, company: { name: pick(COMPANIES) }, start_date: "2018-06", end_date: "2022-02" },
      ],
      education: [{ school: { name: pick(SCHOOLS) }, degrees: ["bachelors"], majors: ["computer science"], end_date: "2016" }],
      linkedin_url: null,
    });
  }
  return { data: out, total: out.length * 7 };
}

export function rank(planObj, batch) {
  return batch.map((p) => {
    const r = rng(p.id.length * 31 + Number(p.id.split("-")[1]));
    const hits = planObj.must_have_skills.filter((s) => p.skills.includes(s)).length;
    const g = (base) => Math.min(100, Math.round(base + r() * 35));
    return {
      id: p.id,
      scores: {
        current_title: g(55), past_titles: g(45), location: p.location?.startsWith("Austin") ? 95 : 55,
        skills: Math.min(100, 40 + hits * 15), education: g(40), experience: p.years_experience >= 5 ? g(60) : g(30), industry: g(40),
      },
      meets_must_haves: hits >= Math.ceil(planObj.must_have_skills.length / 2),
      headline: `(Demo) ${p.years_experience} yrs, ${p.title} at ${p.company}`,
      rationale: "Demo evaluation generated without calling Claude. Set your API keys and turn off DEMO_MODE for real screening.",
      strengths: [`${p.years_experience} years of experience`, ...p.skills.slice(0, 2).map((s) => `Lists ${s}`)],
      gaps: hits < planObj.must_have_skills.length ? ["Missing some must-have skills"] : [],
    };
  });
}
