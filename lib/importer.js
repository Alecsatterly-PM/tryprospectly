// Import a job from a posting link (or pasted text) into the search form's fields.

import dns from "node:dns/promises";
import net from "node:net";
import { z } from "zod";
import { extractStructured } from "./claude.js";

const MAX_BYTES = 2_000_000;
const MAX_TEXT = 30_000;

// ---- Safe fetch ---------------------------------------------------------------
// The URL comes from the user, so only fetch public http(s) addresses: never
// localhost, private networks or cloud metadata endpoints.
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") ||
    (v.startsWith("::ffff:") && isPrivateIp(v.slice(7)));
}

export async function assertPublicUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new UserError("That doesn't look like a link. Paste the full address, starting with https://"); }
  if (!["http:", "https:"].includes(url.protocol)) throw new UserError("Only http and https links can be imported.");
  if (url.username || url.password) throw new UserError("Links with a username or password can't be imported.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new UserError("That address isn't a public web page.");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new UserError("Couldn't find that website. Check the link.");
  if (addrs.some((a) => isPrivateIp(a.address))) throw new UserError("That address isn't a public web page.");
  return url;
}

export async function fetchPage(raw) {
  let url = await assertPublicUrl(raw);
  // Follow redirects by hand so every hop is checked.
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Prospectly/1.0; +https://tryprospectly.com; job import)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get("location")) {
      url = await assertPublicUrl(new URL(res.headers.get("location"), url).toString());
      continue;
    }
    if (!res.ok) throw new UserError(`That page couldn't be opened (error ${res.status}). Some job sites block automated reading; paste the job text instead.`);
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { reader.cancel(); break; }
      chunks.push(value);
    }
    return { html: Buffer.concat(chunks).toString("utf8"), finalUrl: url.toString() };
  }
  throw new UserError("That link redirects too many times.");
}

// ---- Page to text -----------------------------------------------------------------
const decode = (s) =>
  s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));

export function htmlToText(html) {
  return decode(
    html
      .replace(/<(script|style|noscript|svg|nav|footer|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section)>/gi, "\n")
      .replace(/<li[^>]*>/gi, "\n• ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

// Most job sites embed a schema.org JobPosting, which is cleaner than the page text.
export function findJobPosting(html) {
  const blocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  for (const b of blocks) {
    let data;
    try { data = JSON.parse(b.trim()); } catch { continue; }
    const stack = [data];
    while (stack.length) {
      const d = stack.pop();
      if (Array.isArray(d)) { stack.push(...d); continue; }
      if (!d || typeof d !== "object") continue;
      const t = d["@type"];
      if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) return d;
      if (d["@graph"]) stack.push(d["@graph"]);
    }
  }
  return null;
}

function describePosting(p) {
  const loc = [].concat(p.jobLocation || []).map((l) => {
    const a = l?.address || {};
    return [a.addressLocality, a.addressRegion, a.addressCountry?.name || a.addressCountry].filter(Boolean).join(", ");
  }).filter(Boolean);
  const pay = p.baseSalary?.value;
  return [
    `Title: ${p.title || ""}`,
    p.hiringOrganization?.name ? `Company: ${p.hiringOrganization.name}` : "",
    loc.length ? `Location: ${loc.join(" / ")}` : "",
    p.jobLocationType ? `Location type: ${p.jobLocationType}` : "",
    p.applicantLocationRequirements ? `Applicant location: ${JSON.stringify(p.applicantLocationRequirements)}` : "",
    p.employmentType ? `Employment type: ${[].concat(p.employmentType).join(", ")}` : "",
    pay ? `Pay: ${pay.minValue ?? pay.value ?? ""}–${pay.maxValue ?? ""} ${p.baseSalary.currency || ""} per ${pay.unitText || ""}` : "",
    p.experienceRequirements ? `Experience: ${typeof p.experienceRequirements === "string" ? p.experienceRequirements : JSON.stringify(p.experienceRequirements)}` : "",
    p.skills ? `Skills: ${[].concat(p.skills).join(", ")}` : "",
    p.qualifications ? `Qualifications: ${htmlToText(String(p.qualifications))}` : "",
    `Description:\n${htmlToText(String(p.description || ""))}`,
  ].filter(Boolean).join("\n");
}

// ---- Claude: posting -> form fields ------------------------------------------------------
const JobFields = z.object({
  found: z.boolean().describe("False if the text is not a job posting (e.g. a login page, an error page, or a list of many jobs)."),
  title: z.string().describe("The job title as posted, without location or requisition numbers."),
  location: z.string().describe("The office city and state/country, e.g. 'New York, NY'. For remote roles, the country or region people must live in. Empty if not stated."),
  arrangement: z.enum(["onsite", "hybrid", "remote"]).describe("Work arrangement. Use onsite if not stated."),
  experience: z.string().describe("Years and level of experience required, in a short phrase. Empty if not stated."),
  description: z.string().describe("3-6 sentences in plain language: what the person will own, who they'll work with, and what success looks like. Written for a recruiter, not copied boilerplate. No benefits, EEO or company-history filler."),
  mustHaves: z.string().describe("Comma-separated true requirements (skills, domain, credentials). Keep to the 3-6 that matter most."),
  niceToHaves: z.string().describe("Comma-separated preferred qualifications. Empty if none."),
  company: z.string().describe("One short line about the hiring company: industry, size, stage. Empty if unknown."),
  compensation: z.string().describe("Pay range as posted, e.g. '$185k–$215k + bonus'. Empty if not stated."),
});

const IMPORT_SYSTEM = `You turn a job posting into a recruiter's search brief. Extract only what the posting says or
clearly implies; leave a field empty rather than inventing it. Separate genuine requirements from nice-to-haves
(postings often list everything as "requirements"; keep must-haves to what would truly disqualify someone).`;

export async function importJob({ url, text }) {
  let source = { type: url ? "link" : "text", url: url || null };
  let content;
  if (url) {
    const li = linkedInJobUrl(url);
    if (li) return importLinkedIn(li, source);
    const { html, finalUrl } = await fetchPage(url);
    source.url = finalUrl;
    const posting = findJobPosting(html);
    content = posting ? describePosting(posting) : htmlToText(html);
    source.structured = !!posting;
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleTag) source.pageTitle = decode(titleTag[1]).trim().slice(0, 200);
  } else {
    content = String(text || "").trim();
  }
  if (content.replace(/\s/g, "").length < 120) {
    throw new UserError(url
      ? "That page didn't have readable job details (it may need a login or load the job with JavaScript). Paste the job text instead."
      : "Paste the full job description: title, responsibilities and requirements.");
  }
  return extractJob(content, source, url);
}

async function extractJob(content, source, url) {
  const job = await extractStructured({
    system: IMPORT_SYSTEM,
    user: `Job posting:\n\n${content.slice(0, MAX_TEXT)}`,
    schema: JobFields,
  });
  if (!job.found) throw new UserError("That page doesn't look like a single job posting. Try the link to the job itself, or paste the job text.");
  const { found, ...fields } = job;
  return { job: { ...fields, radius: fields.arrangement === "remote" ? undefined : 20 }, source };
}

// ---- LinkedIn ----------------------------------------------------------------------
// Public LinkedIn job pages can be read without signing in, but LinkedIn sometimes sends
// automated visitors to a sign-in wall. Then the recruiter pastes the description instead.
const LINKEDIN_PASTE = "LinkedIn didn't let us read that job. On LinkedIn, select the job description, copy it and paste it into the description box.";

export function linkedInJobUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  const id = u.searchParams.get("currentJobId") || (u.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/) || [])[1];
  if (!id || !/^\d{6,15}$/.test(id)) throw new UserError("That LinkedIn link isn't a job posting. Open the job on LinkedIn and copy its link (it contains /jobs/view/).", { paste: true });
  return `https://www.linkedin.com/jobs/view/${id}/`;
}

async function importLinkedIn(url, source) {
  let page;
  try { page = await fetchPage(url); } catch (e) { throw new UserError(LINKEDIN_PASTE, { paste: true }); }
  const { html, finalUrl } = page;
  if (/authwall|\/login|checkpoint/i.test(finalUrl)) throw new UserError(LINKEDIN_PASTE, { paste: true });
  const pick = (re) => { const m = html.match(re); return m ? htmlToText(m[1]).replace(/\s+/g, " ").trim() : ""; };
  const title = pick(/<h1[^>]*top-card-layout__title[^>]*>([\s\S]*?)<\/h1>/i);
  const company = pick(/topcard__org-name-link[^>]*>([\s\S]*?)<\/a>/i);
  const location = pick(/topcard__flavor--bullet[^>]*>([\s\S]*?)<\/span>/i);
  const pickText = (re) => { const m = html.match(re); return m ? htmlToText(m[1]).trim() : ""; };
  const desc = pickText(/show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>\s*<button/i) || pickText(/description__text[^>]*>([\s\S]*?)<\/section>/i);
  const criteria = [...html.matchAll(/description__job-criteria-subheader[^>]*>([\s\S]*?)<\/h3>[\s\S]*?description__job-criteria-text[^>]*>([\s\S]*?)<\/span>/gi)]
    .map((m) => `${htmlToText(m[1]).trim()}: ${htmlToText(m[2]).trim()}`);
  if (!title || desc.length < 120) throw new UserError(LINKEDIN_PASTE, { paste: true });
  source = { ...source, url: finalUrl, site: "LinkedIn" };
  const content = [`Title: ${title}`, company ? `Company: ${company}` : "", location ? `Location: ${location}` : "", ...criteria, `Description:\n${desc}`].filter(Boolean).join("\n");
  return extractJob(content, source, url);
}

export class UserError extends Error {
  constructor(message, extra = {}) { super(message); this.userFacing = true; Object.assign(this, extra); }
}
