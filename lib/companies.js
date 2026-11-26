// Company directory: company name -> website domain, learned from the PDL records searches already
// buy (current job, past jobs, schools). Shared across all accounts and never paid for twice.
// It lets every profile and job show its company logo even when one record lacks the website.
//
// Logos themselves are never stored: Brandfetch requires them to be hotlinked from its CDN
// (free up to 1M loads a month), so only the name -> domain link is kept here.
//
// Store layout: n/<normalized name> -> { name, domains: { "acme.com": 12, ... }, updatedAt }

import { domainOf } from "./pdl.js";

const SUFFIX = /\b(inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|ag|bv|pty)\b\.?/g;
export const normCo = (s) => String(s || "").toLowerCase().replace(/\(.*?\)/g, " ").replace(SUFFIX, " ").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const arr = (v) => (Array.isArray(v) ? v : []);

// Every (name, domain) pair in raw PDL records.
export function companyPairs(records) {
  const out = [];
  const add = (name, site) => { const n = normCo(name); const d = domainOf(site); if (n && d) out.push([n, str(name), d]); };
  for (const p of records || []) {
    if (!p) continue;
    add(p.job_company_name, p.job_company_website);
    for (const e of arr(p.experience)) add(e?.company?.name, e?.company?.website);
    for (const e of arr(p.education)) add(e?.school?.name, e?.school?.website);
  }
  return out;
}

const best = (entry) => {
  const ds = Object.entries(entry?.domains || {});
  return ds.length ? ds.sort((a, b) => b[1] - a[1])[0][0] : null;
};

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export function createCompanyDirectory(store) {
  const get = (k) => store.get(k, { type: "json" }).catch(() => null);
  return {
    // Learn from raw PDL records (each record counts a pair once).
    async learn(records) {
      const agg = new Map();
      for (const [n, name, d] of companyPairs(records)) {
        const a = agg.get(n) || { name, domains: {} };
        a.domains[d] = (a.domains[d] || 0) + 1;
        agg.set(n, a);
      }
      await mapLimit([...agg.entries()], 16, async ([n, a]) => {
        const cur = (await get(`n/${n}`)) || { name: a.name, domains: {} };
        for (const [d, c] of Object.entries(a.domains)) cur.domains[d] = (cur.domains[d] || 0) + c;
        // Keep the 5 most common websites for a name.
        cur.domains = Object.fromEntries(Object.entries(cur.domains).sort((x, y) => y[1] - x[1]).slice(0, 5));
        cur.updatedAt = Date.now();
        await store.setJSON(`n/${n}`, cur);
      });
      return agg.size;
    },
    // names -> Map(normalized name -> most common domain)
    async lookup(names) {
      const keys = [...new Set(names.map(normCo).filter(Boolean))];
      const found = await mapLimit(keys, 16, (k) => get(`n/${k}`));
      return new Map(keys.map((k, i) => [k, best(found[i])]).filter(([, d]) => d));
    },
    // Fill missing websites on a compact profile (current job, history, schools). Mutates and returns it.
    async fill(p) {
      if (!p) return p;
      const want = [];
      if (p.company && !p.company_domain) want.push(p.company);
      for (const e of p.experience || []) if (e.company && !e.company_domain) want.push(e.company);
      for (const e of p.education || []) if (e.school && !e.school_domain) want.push(e.school);
      if (!want.length) return p;
      const m = await this.lookup(want);
      const d = (name) => m.get(normCo(name)) || null;
      if (p.company && !p.company_domain) p.company_domain = d(p.company);
      for (const e of p.experience || []) if (e.company && !e.company_domain) e.company_domain = d(e.company);
      for (const e of p.education || []) if (e.school && !e.school_domain) e.school_domain = d(e.school);
      return p;
    },
  };
}

// The hiring company's name for a job: set on jobs from a connected careers site, or read from
// the source label ("From Mercury on Greenhouse").
export function hiringCompanyOf(job = {}) {
  return str(job.hiringCompany) || str(String(job.sourceKind || "").match(/^From (.+?) on [^]+$/)?.[1]) || null;
}

// Job boards and ATS hosts: a posting there says nothing about the hiring company's own website.
const BOARD_HOST = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|recruitee\.com|myworkdayjobs\.com|workday\.com|linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|wellfound\.com|builtin\.com|jobvite\.com|icims\.com|bamboohr\.com|breezy\.hr|teamtailor\.com|personio\.(de|com)|rippling\.com|dover\.(io|com)|ycombinator\.com)$/;

// The hiring company's website from the posting link, when the posting is on the company's own site.
export function domainFromPosting(url) {
  const d = domainOf(url);
  return d && !BOARD_HOST.test(d) ? d : null;
}
