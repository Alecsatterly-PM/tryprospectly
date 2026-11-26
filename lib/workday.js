// Workday requisitions.
//
// Sample data for now: these stand in for open requisitions pulled from Workday
// Recruiting. Swap listRequisitions() for a real Workday API call later; the page only
// relies on the shape below.

const SAMPLE_REQUISITIONS = [
  {
    id: "REQ-24017",
    title: "Director of Product Management, AI Talent Products",
    department: "Product",
    hiringManager: "Jordan Lee",
    openings: 1,
    postedOn: "2026-11-12",
    status: "Open",
    location: "Lansdale, PA",
    arrangement: "hybrid",
    radius: 20,
    experience: "10+ years in product management, including leading other PMs",
    description:
      "Lead product strategy and delivery for our AI-powered recruiting suite: sourcing, candidate matching and recruiter copilots used by talent acquisition teams. You'll own the roadmap, manage a team of three product managers, partner closely with engineering, data science and design, and work directly with enterprise HR and recruiting leaders to turn their workflows into products they love. Success in year one: ship the next generation of AI candidate matching and grow recruiter adoption across our top 50 customers.",
    mustHaves: "HR tech or recruiting technology product experience, AI/ML-powered products, agile product delivery",
    niceToHaves: "Recruiting or HR practitioner background, enterprise SaaS, managing product managers",
    exclusions: "",
    company: "Mid-size HR technology company, ~600 employees, enterprise customers",
    compensation: "$185k–$215k + bonus",
  },
  {
    id: "REQ-24031",
    title: "Senior Backend Engineer, Payments",
    department: "Engineering",
    hiringManager: "Priya Raman",
    openings: 2,
    postedOn: "2026-11-05",
    status: "Open",
    location: "Austin, TX",
    arrangement: "hybrid",
    radius: 30,
    experience: "6+ years building backend systems",
    description:
      "Own the services behind our payments platform: money movement, ledgering and reconciliation. You'll design APIs used by every product team, improve reliability for a system that moves billions of dollars a year, and mentor engineers on the payments team. Success in year one: lead the migration to our new ledger service with zero customer-facing incidents.",
    mustHaves: "Go, PostgreSQL, distributed systems",
    niceToHaves: "Payments or fintech, Kafka, AWS",
    exclusions: "Contractors and agencies",
    company: "Growth-stage fintech, Series C, ~250 employees",
    compensation: "$170k–$200k + equity",
  },
  {
    id: "REQ-24044",
    title: "Corporate Controller",
    department: "Finance",
    hiringManager: "Sam Ortiz",
    openings: 1,
    postedOn: "2026-10-28",
    status: "Open",
    location: "Denver, CO",
    arrangement: "onsite",
    radius: 30,
    experience: "10+ years in accounting, 3+ as a controller or assistant controller",
    description:
      "Lead the accounting team and own the monthly close, consolidated financial statements, audit and internal controls for a multi-entity company preparing for an IPO. You'll manage a team of six, partner with FP&A and the CFO, and modernize our close process. Success in year one: a 5-day close and a clean first audit as a public-company-ready business.",
    mustHaves: "CPA, US GAAP, month-end close, multi-entity consolidation",
    niceToHaves: "NetSuite, SOX, Big 4 audit background, pre-IPO experience",
    exclusions: "",
    company: "Profitable consumer products company, ~900 employees, pre-IPO",
    compensation: "$190k–$220k + bonus",
  },
];

export async function listRequisitions() {
  return { source: "workday", sample: true, requisitions: SAMPLE_REQUISITIONS };
}
