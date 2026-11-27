// The shared profile library: ONE record per person (`p/<pdl id>` in the "pdl-profiles" store),
// in PDL's own format. Everything Prospectly pays for about that person is merged into it, so it
// gets richer every time anyone buys something, and is never bought again:
//   - PDL search results (saved whole when bought, see profile-cache.js)
//   - fresh PDL records from contact lookups (replace the PDL fields, keep what others added)
//   - FullEnrich lookups (contact details, plus anything PDL was missing or hid on our plan)
// `_sources` records where and when data came from; `_filled` lists fields another source filled.

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const arr = (v) => (Array.isArray(v) ? v : []);
// PDL plans hide some fields as `true` ("exists, not on your plan"); treat those as empty.
const empty = (v) => v == null || v === true || v === false || v === "" || (Array.isArray(v) && !v.length);
const uniq = (list, key = (x) => String(x).toLowerCase()) => {
  const seen = new Set();
  return list.filter((x) => { const k = key(x); if (!k || seen.has(k)) return false; seen.add(k); return true; });
};

function fill(rec, field, value, filled) {
  if (empty(value) || !empty(rec[field])) return;
  rec[field] = value;
  filled.add(field);
}

// Add personal emails and phone numbers (from any source) into PDL's contact fields.
export function addContact(record, { personalEmails = [], phones = [], mobile = null } = {}, filled = new Set()) {
  const rec = { ...record };
  const emails = uniq([...arr(rec.personal_emails).filter(str), ...personalEmails.filter(str)].map((e) => e.toLowerCase()));
  if (emails.length && emails.length !== arr(rec.personal_emails).filter(str).length) { rec.personal_emails = emails; filled.add("personal_emails"); }
  if (!str(rec.recommended_personal_email) && emails[0]) { rec.recommended_personal_email = emails[0]; filled.add("recommended_personal_email"); }
  const nums = uniq([...arr(rec.phone_numbers).filter(str), ...phones.filter(str)], (n) => String(n).replace(/[^\d+]/g, ""));
  if (nums.length && nums.length !== arr(rec.phone_numbers).filter(str).length) { rec.phone_numbers = nums; filled.add("phone_numbers"); }
  if (!str(rec.mobile_phone) && (mobile || phones[0])) { rec.mobile_phone = mobile || phones[0]; filled.add("mobile_phone"); }
  return rec;
}

const isoMonth = (s) => (str(s) ? String(s).slice(0, 7) : null);

// Merge one FullEnrich result (data[0] of the enrichment response) into a PDL record.
export function mergeFullEnrich(record, fe, now = Date.now()) {
  const filled = new Set(record._filled || []);
  const ci = fe?.contact_info || {};
  const okEmail = (e) => e?.email && !/^INVALID/.test(e.status || "");
  const personal = [ci.most_probable_personal_email, ...arr(ci.personal_emails)].filter(okEmail).map((e) => e.email);
  const phoneList = [ci.most_probable_phone, ...arr(ci.phones)].filter((p) => p?.number && p.line_type !== "LANDLINE" && p.line_status !== "INACTIVE");
  const mobile = phoneList.find((p) => p.line_type === "MOBILE")?.number || null;
  let rec = addContact(record, { personalEmails: personal, phones: phoneList.map((p) => p.number), mobile }, filled);

  const pr = fe?.profile || {};
  fill(rec, "full_name", str(pr.full_name), filled);
  fill(rec, "first_name", str(pr.first_name), filled);
  fill(rec, "last_name", str(pr.last_name), filled);
  fill(rec, "headline", str(pr.headline), filled);
  fill(rec, "summary", str(pr.description), filled);
  const li = str(pr.social_profiles?.professional_network?.url);
  fill(rec, "linkedin_url", li ? li.replace(/^https?:\/\/(www\.)?/, "") : null, filled);
  const loc = pr.location || {};
  fill(rec, "location_locality", str(loc.city)?.toLowerCase(), filled);
  fill(rec, "location_region", str(loc.region)?.toLowerCase(), filled);
  fill(rec, "location_country", str(loc.country)?.toLowerCase(), filled);
  fill(rec, "location_name", [loc.city, loc.region, loc.country].filter(str).join(", ").toLowerCase() || null, filled);
  // Skills: union of both sources.
  const skills = uniq([...arr(rec.skills).filter(str), ...arr(pr.skills).filter(str).map((s) => s.toLowerCase())]);
  if (skills.length > arr(rec.skills).filter(str).length) { rec.skills = skills; filled.add("skills"); }
  fill(rec, "languages", arr(pr.languages).map((l) => ({ name: str(l.language)?.toLowerCase(), proficiency: l.proficiency || null })).filter((l) => l.name), filled);
  // Job and education history only when PDL had none (never two versions of the same history).
  const jobs = arr(pr.employment?.all).map((j) => ({
    title: { name: str(j.title)?.toLowerCase() || null },
    company: { name: str(j.company?.name)?.toLowerCase() || null, website: str(j.company?.domain), linkedin_url: str(j.company?.social_profiles?.professional_network?.url)?.replace(/^https?:\/\/(www\.)?/, "") || null, size: null, industry: str(j.company?.industry?.main_industry)?.toLowerCase() || null },
    start_date: isoMonth(j.start_at), end_date: isoMonth(j.end_at), is_primary: !!j.is_current,
  })).filter((j) => j.title.name || j.company.name);
  fill(rec, "experience", jobs, filled);
  const cur = pr.employment?.current;
  fill(rec, "job_title", str(cur?.title)?.toLowerCase(), filled);
  fill(rec, "job_company_name", str(cur?.company?.name)?.toLowerCase(), filled);
  fill(rec, "job_company_website", str(cur?.company?.domain), filled);
  fill(rec, "education", arr(pr.educations).map((e) => ({ school: { name: str(e.school_name)?.toLowerCase() || null }, degrees: str(e.degree) ? [e.degree.toLowerCase()] : [], majors: [], start_date: isoMonth(e.start_at), end_date: isoMonth(e.end_at) })).filter((e) => e.school.name), filled);

  rec._filled = [...filled];
  rec._sources = { ...(record._sources || {}), fullenrich: { at: now } };
  return rec;
}

// A freshly bought PDL record replaces the PDL fields, keeping contact details and gaps other
// sources added (no second copy of the person).
export function mergePdlFresh(old, fresh, now = Date.now()) {
  if (!old) return { ...fresh, _sources: { pdl: { at: now } } };
  const filled = new Set();
  let rec = addContact({ ...fresh }, {
    personalEmails: arr(old.personal_emails).filter(str),
    phones: arr(old.phone_numbers).filter(str),
    mobile: str(old.mobile_phone),
  }, filled);
  for (const f of old._filled || []) if (empty(rec[f]) && !empty(old[f])) { rec[f] = old[f]; filled.add(f); }
  if (old._match) rec._match = old._match;
  rec._filled = [...filled];
  rec._sources = { ...(old._sources || {}), pdl: { at: now } };
  return rec;
}

// Read-modify-write one library record. `fn(old)` returns the new record (or null to skip).
export async function updateLibrary(profiles, id, fn) {
  if (!profiles || !id) return null;
  const old = await profiles.get(`p/${id}`, { type: "json" }).catch(() => null);
  const next = fn(old);
  if (next) await profiles.setJSON(`p/${id}`, next);
  return next;
}
