// Careers-site connections: list a company's open jobs from its ATS's free public job-board API.
//
// No partner deals or customer credentials: these are the feeds ATSs publish so careers
// pages can show live jobs. Only posted (public) jobs are visible this way.
//
// Supported: Greenhouse, Lever, SmartRecruiters, Ashby, Workable, Recruitee.
// Workday has no official public API; it's detected and reported as not yet supported.

import { htmlToText, fetchPage, UserError } from "./importer.js";

const UA = "Mozilla/5.0 (compatible; Prospectly/1.0; +https://tryprospectly.com)";
const MAX_LIST = 100;

export const ATS_NAMES = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  smartrecruiters: "SmartRecruiters",
  ashby: "Ashby",
  workable: "Workable",
  recruitee: "Recruitee",
  workday: "Workday",
};

const SLUG = "[A-Za-z0-9][A-Za-z0-9_.-]{0,99}";
const SLUG_RE = new RegExp(`^${SLUG}$`);

// Patterns that identify an ATS board in a URL (or anywhere in a careers page's HTML).
const PATTERNS = [
  { ats: "greenhouse", re: new RegExp(`(?:boards|job-boards)(?:\\.eu)?\\.greenhouse\\.io/embed/job_board(?:/js)?\\?for=(${SLUG})`, "i") },
  { ats: "greenhouse", re: new RegExp(`(?:boards|job-boards)(?:\\.eu)?\\.greenhouse\\.io/(?!embed\\b)(${SLUG})`, "i") },
  { ats: "greenhouse", re: new RegExp(`boards-api\\.greenhouse\\.io/v1/boards/(${SLUG})`, "i") },
  { ats: "lever", re: new RegExp(`jobs\\.(?:eu\\.)?lever\\.co/(${SLUG})`, "i") },
  { ats: "lever", re: new RegExp(`api\\.(?:eu\\.)?lever\\.co/v0/postings/(${SLUG})`, "i") },
  { ats: "smartrecruiters", re: new RegExp(`(?:jobs|careers)\\.smartrecruiters\\.com/(${SLUG})`, "i") },
  { ats: "smartrecruiters", re: new RegExp(`api\\.smartrecruiters\\.com/v1/companies/(${SLUG})`, "i") },
  { ats: "ashby", re: new RegExp(`jobs\\.ashbyhq\\.com/(${SLUG})`, "i") },
  { ats: "workable", re: new RegExp(`apply\\.workable\\.com/(?!api\\b)(${SLUG})`, "i") },
  { ats: "workable", re: new RegExp(`(?:https?://)?(${SLUG})\\.workable\\.com`, "i") },
  { ats: "recruitee", re: new RegExp(`(?:https?://)?(${SLUG})\\.recruitee\\.com`, "i") },
  { ats: "workday", re: /([a-z0-9-]+)\.(?:wd\d+\.)?myworkdayjobs\.com/i },
];

const NOT_SLUGS = new Set(["www", "apply", "jobs", "careers", "api", "embed", "app"]);

// Find the ATS and company in a URL or string. Returns { ats, company } or null.
export function detectBoard(input) {
  const s = String(input || "");
  for (const { ats, re } of PATTERNS) {
    const m = s.match(re);
    if (m && !NOT_SLUGS.has(m[1].toLowerCase())) return { ats, company: m[1].replace(/[.]+$/, "") };
  }
  return null;
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 404) return null;
  if (res.status === 429) throw new UserError("That careers site is busy right now. Try again in a minute.");
  if (!res.ok) throw new Error(`${new URL(url).hostname} returned ${res.status}`);
  return res.json();
}

const enc = encodeURIComponent;
const isoDay = (d) => { const t = d ? new Date(d) : null; return t && !isNaN(t) ? t.toISOString().slice(0, 10) : null; };
const arrangementOf = (s) => {
  const v = String(s || "").toLowerCase();
  return v.includes("remote") ? "remote" : v.includes("hybrid") ? "hybrid" : v.includes("site") || v.includes("office") ? "onsite" : null;
};

// ---- Per-ATS adapters: list() -> { companyName, jobs }, job(id) -> { job, text } -------------
// Each job: { id, title, location, department, arrangement, postedOn, url }

const adapters = {
  greenhouse: {
    async list(c) {
      const [board, data] = await Promise.all([
        getJSON(`https://boards-api.greenhouse.io/v1/boards/${enc(c)}`).catch(() => null),
        getJSON(`https://boards-api.greenhouse.io/v1/boards/${enc(c)}/jobs`),
      ]);
      if (!data) return null;
      return {
        companyName: board?.name || data.jobs?.[0]?.company_name || null,
        jobs: (data.jobs || []).map((j) => ({
          id: String(j.id), title: j.title, location: j.location?.name || "", department: "",
          arrangement: arrangementOf(j.location?.name), postedOn: isoDay(j.first_published || j.updated_at), url: j.absolute_url,
        })),
      };
    },
    async job(c, id) {
      const j = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${enc(c)}/jobs/${enc(id)}?pay_transparency=true`);
      if (!j) return null;
      // Greenhouse returns the description as escaped HTML.
      const html = String(j.content || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      const pay = (j.pay_input_ranges || []).map((p) => `${p.title || "Pay"}: ${p.min_cents / 100}–${p.max_cents / 100} ${p.currency_type || ""}`).join("; ");
      return {
        title: j.title, url: j.absolute_url,
        text: lines([`Title: ${j.title}`, `Company: ${j.company_name || c}`, `Location: ${j.location?.name || ""}`,
          (j.departments || []).length ? `Department: ${j.departments.map((d) => d.name).join(", ")}` : "",
          pay ? `Pay: ${pay}` : "", `Description:\n${htmlToText(html)}`]),
      };
    },
  },

  lever: {
    async list(c) {
      const data = await getJSON(`https://api.lever.co/v0/postings/${enc(c)}?mode=json`);
      if (!Array.isArray(data)) return null;
      return {
        companyName: null,
        jobs: data.map((j) => ({
          id: j.id, title: j.text, location: j.categories?.location || "", department: j.categories?.team || j.categories?.department || "",
          arrangement: arrangementOf(j.workplaceType), postedOn: isoDay(j.createdAt), url: j.hostedUrl,
        })),
      };
    },
    async job(c, id) {
      const j = await getJSON(`https://api.lever.co/v0/postings/${enc(c)}/${enc(id)}`);
      if (!j) return null;
      const sal = j.salaryRange ? `${j.salaryRange.min}–${j.salaryRange.max} ${j.salaryRange.currency || ""} per ${j.salaryRange.interval || ""}` : "";
      return {
        title: j.text, url: j.hostedUrl,
        text: lines([`Title: ${j.text}`, `Location: ${j.categories?.location || ""}`, j.workplaceType ? `Workplace: ${j.workplaceType}` : "",
          j.categories?.team ? `Team: ${j.categories.team}` : "", sal ? `Pay: ${sal}` : "",
          `Description:\n${j.descriptionPlain || htmlToText(j.description || "")}`,
          ...(j.lists || []).map((l) => `${l.text}:\n${htmlToText(l.content || "")}`),
          j.salaryDescriptionPlain ? `Compensation:\n${j.salaryDescriptionPlain}` : ""]),
      };
    },
  },

  smartrecruiters: {
    async list(c, q) {
      const data = await getJSON(`https://api.smartrecruiters.com/v1/companies/${enc(c)}/postings?limit=${MAX_LIST}${q ? `&q=${enc(q)}` : ""}`);
      if (!data || (!data.totalFound && !q)) return null; // unknown companies return an empty list, not 404
      const loc = (l) => l?.fullLocation || [l?.city, l?.region, l?.country?.toUpperCase()].filter(Boolean).join(", ");
      return {
        companyName: data.content?.[0]?.company?.name || null,
        total: data.totalFound,
        searchedServer: !!q,
        jobs: (data.content || []).map((j) => ({
          id: j.id, title: j.name, location: loc(j.location), department: j.department?.label || j.function?.label || "",
          arrangement: j.location?.remote ? "remote" : j.location?.hybrid ? "hybrid" : "onsite", postedOn: isoDay(j.releasedDate),
          url: `https://jobs.smartrecruiters.com/${enc(c)}/${enc(j.id)}`,
        })),
      };
    },
    async job(c, id) {
      const j = await getJSON(`https://api.smartrecruiters.com/v1/companies/${enc(c)}/postings/${enc(id)}`);
      if (!j) return null;
      const s = j.jobAd?.sections || {};
      const sec = (x) => (x?.text ? `${x.title || ""}:\n${htmlToText(x.text)}` : "");
      return {
        title: j.name, url: j.postingUrl,
        text: lines([`Title: ${j.name}`, `Company: ${j.company?.name || c}`, `Location: ${j.location?.fullLocation || ""}`,
          j.location?.remote ? "Location type: remote" : j.location?.hybrid ? "Location type: hybrid" : "",
          j.experienceLevel?.label ? `Experience level: ${j.experienceLevel.label}` : "",
          sec(s.jobDescription), sec(s.qualifications), sec(s.additionalInformation), sec(s.companyDescription)]),
      };
    },
  },

  ashby: {
    async fetchAll(c) {
      return getJSON(`https://api.ashbyhq.com/posting-api/job-board/${enc(c)}?includeCompensation=true`);
    },
    async list(c) {
      const data = await this.fetchAll(c);
      if (!data?.jobs) return null;
      return {
        companyName: null,
        jobs: data.jobs.filter((j) => j.isListed !== false).map((j) => ({
          id: j.id, title: j.title, location: j.location || "", department: j.department || j.team || "",
          arrangement: arrangementOf(j.workplaceType) || (j.isRemote ? "remote" : null), postedOn: isoDay(j.publishedAt), url: j.jobUrl,
        })),
      };
    },
    async job(c, id) {
      const data = await this.fetchAll(c);
      const j = data?.jobs?.find((x) => x.id === id);
      if (!j) return null;
      return {
        title: j.title, url: j.jobUrl,
        text: lines([`Title: ${j.title}`, `Location: ${j.location || ""}`, j.workplaceType ? `Workplace: ${j.workplaceType}` : "",
          j.department ? `Department: ${j.department}` : "",
          j.compensation?.compensationTierSummary ? `Pay: ${j.compensation.compensationTierSummary}` : "",
          `Description:\n${j.descriptionPlain || htmlToText(j.descriptionHtml || "")}`]),
      };
    },
  },

  workable: {
    async fetchAll(c) {
      return getJSON(`https://apply.workable.com/api/v1/widget/accounts/${enc(c)}?details=true`);
    },
    async list(c) {
      const data = await this.fetchAll(c);
      if (!data?.jobs) return null;
      return {
        companyName: data.name || null,
        jobs: data.jobs.map((j) => ({
          id: j.shortcode, title: j.title, location: [j.city, j.state, j.country].filter(Boolean).join(", "), department: j.department || "",
          arrangement: j.telecommuting ? "remote" : null, postedOn: isoDay(j.published_on || j.created_at), url: j.url || j.shortlink,
        })),
      };
    },
    async job(c, id) {
      const data = await this.fetchAll(c);
      const j = data?.jobs?.find((x) => x.shortcode === id);
      if (!j) return null;
      return {
        title: j.title, url: j.url,
        text: lines([`Title: ${j.title}`, `Company: ${data.name || c}`, `Location: ${[j.city, j.state, j.country].filter(Boolean).join(", ")}`,
          j.telecommuting ? "Location type: remote" : "", j.experience ? `Experience: ${j.experience}` : "",
          `Description:\n${htmlToText(j.description || "")}`, j.requirements ? `Requirements:\n${htmlToText(j.requirements)}` : ""]),
      };
    },
  },

  recruitee: {
    async fetchAll(c) {
      return getJSON(`https://${enc(c)}.recruitee.com/api/offers/`);
    },
    async list(c) {
      const data = await this.fetchAll(c);
      if (!data?.offers) return null;
      return {
        companyName: data.offers[0]?.company_name || null,
        jobs: data.offers.map((j) => ({
          id: String(j.id), title: j.title, location: j.location || [j.city, j.country].filter(Boolean).join(", "), department: j.department || "",
          arrangement: j.remote ? "remote" : j.hybrid ? "hybrid" : j.on_site ? "onsite" : null, postedOn: isoDay(j.published_at || j.created_at), url: j.careers_url,
        })),
      };
    },
    async job(c, id) {
      const data = await this.fetchAll(c);
      const j = data?.offers?.find((x) => String(x.id) === String(id));
      if (!j) return null;
      return {
        title: j.title, url: j.careers_url,
        text: lines([`Title: ${j.title}`, `Company: ${j.company_name || c}`, `Location: ${j.location || ""}`,
          j.remote ? "Location type: remote" : j.hybrid ? "Location type: hybrid" : "",
          j.salary?.min ? `Pay: ${j.salary.min}–${j.salary.max} ${j.salary.currency || ""} per ${j.salary.period || ""}` : "",
          `Description:\n${htmlToText(j.description || "")}`, j.requirements ? `Requirements:\n${htmlToText(j.requirements)}` : ""]),
      };
    },
  },
};

const lines = (arr) => arr.filter(Boolean).join("\n");

function prettyName(slug) {
  return slug.replace(/[-_.]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

// Resolve what the recruiter typed (careers URL, ATS board URL or company name) to a board.
export async function resolveBoard(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new UserError("Paste your careers page link.");
  let board = detectBoard(raw);

  // A company's own careers page (careers.acme.com): look for an ATS embed in the page.
  if (!board && /[./]/.test(raw)) {
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const { html, finalUrl } = await fetchPage(url).catch((e) => {
      throw e.userFacing ? new UserError("Couldn't open that careers page. Check the link, or paste the link to your job board instead.") : e;
    });
    board = detectBoard(finalUrl) || detectBoard(html);
    if (!board) throw new UserError("We couldn't find a supported job board on that page. Open one of your jobs and paste that link instead (for example jobs.lever.co/yourcompany or boards.greenhouse.io/yourcompany).");
  }

  // Just a name ("acme"): try it on every supported ATS and take the first with jobs.
  if (!board) {
    const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (!slug) throw new UserError("Paste your careers page link.");
    const order = ["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "recruitee"];
    const found = await Promise.all(order.map((ats) => adapters[ats].list(slug).then((r) => (r?.jobs?.length ? ats : null)).catch(() => null)));
    const ats = found.find(Boolean);
    if (!ats) throw new UserError(`We couldn't find a job board for "${raw}". Paste the link to your careers page or one of your job postings instead.`);
    board = { ats, company: slug };
  }

  if (board.ats === "workday") {
    throw new UserError("Workday careers sites aren't supported yet. In the meantime, open a job on your Workday site and import it from the Job link tab.");
  }
  if (!SLUG_RE.test(board.company)) throw new UserError("That link doesn't look like a job board.");
  return board;
}

// List open jobs. `q` filters by title, location or department.
export async function listJobs({ ats, company, q = "" }) {
  const adapter = adapters[ats];
  if (!adapter || !SLUG_RE.test(String(company || ""))) throw new UserError("Unknown job board.");
  q = String(q || "").trim().slice(0, 100);
  const data = await adapter.list(company, q);
  if (!data) throw new UserError(`No public job board was found for "${company}" on ${ATS_NAMES[ats]}. Check the link.`);
  let jobs = data.jobs;
  if (q && !data.searchedServer) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    jobs = jobs.filter((j) => { const hay = `${j.title} ${j.location} ${j.department}`.toLowerCase(); return terms.every((t) => hay.includes(t)); });
  }
  const total = data.total ?? jobs.length;
  jobs = jobs.sort((a, b) => String(b.postedOn || "").localeCompare(String(a.postedOn || ""))).slice(0, MAX_LIST);
  return { ats, atsName: ATS_NAMES[ats], company, companyName: data.companyName || prettyName(company), total, jobs };
}

// Full text of one job, ready for the importer.
export async function jobText({ ats, company, id }) {
  const adapter = adapters[ats];
  if (!adapter || !SLUG_RE.test(String(company || "")) || !id || String(id).length > 200) throw new UserError("Unknown job.");
  const j = await adapter.job(company, String(id));
  if (!j) throw new UserError("That job is no longer posted.");
  return j;
}

// One request handler for both servers. GET: { board } or { ats, company } + q -> jobs.
// POST { ats, company, id } -> search-form fields for that job.
export async function handleAtsJobs(params) {
  let { ats, company } = params;
  if (!ats || !company) ({ ats, company } = await resolveBoard(params.board));
  return listJobs({ ats, company, q: params.q });
}

export async function importAtsJob({ ats, company, id }, importJob) {
  const j = await jobText({ ats, company, id });
  const result = await importJob({ text: j.text });
  return { job: result.job, source: { type: "ats", ats, atsName: ATS_NAMES[ats], company, id: String(id), url: j.url } };
}
