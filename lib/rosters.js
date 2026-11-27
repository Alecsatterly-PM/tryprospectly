// State nursing license rosters: official lists of licensed nurses that boards publish as open
// data. Staff RNs mostly don't appear in the federal NPI registry (they don't bill insurance),
// so for nursing roles these fill the gap. Starts with Texas.
//
// Texas: Board of Nursing "RN-Active" on the Texas Open Data Portal (https://data.texas.gov/d/beaa-5hsm):
// every current RN license with employer, practice setting, specialty, nursing school and
// graduation date, county of residence and any board action. Gender and ethnicity are also in
// the dataset; we never request, store or use them.

const TX = "https://data.texas.gov/resource/beaa-5hsm.json";
const TX_VERIFY = "https://www.bon.texas.gov/licensure_verification.asp.html";
const FIELDS = ["license_number", "first_name", "middle_name", "last_name", "license_status", "lincense_expiration_date", "texas_license_issuance_date",
  "county_of_residence", "employment_status", "primary_practice_setting", "primary_practice_position_type", "primary_specialty", "highest_degree",
  "current_advanced_practice_recognition", "current_board_action", "name_of_basic_nursing_school", "graduation_date_from_nursing_school", "place_of_employment"];

// The board's specialty categories (Texas codes), which the planner picks from.
export const NURSING_SPECIALTIES = {
  "intensive/critical care": "11", "medical/surgical": "5", "emergency care": "9", "pediatrics": "6", "operating/recovery care": "14",
  "geriatrics": "3", "obstetrics/gynecology": "4", "general practice": "2", "psych/mental health": "7", "oncology": "13", "neonatology": "12",
  "home health": "10", "community/public health": "1", "anesthesia": "8", "rehabilitation": "15", "occupational/environment": "16",
};

const low = (s) => String(s || "").trim().toLowerCase();
const title = (s) => low(s).replace(/(^|[\s\-/(&.'])([a-z])/g, (_, a, c) => a + c.toUpperCase()).replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`);
const label = (v) => String(v || "").replace(/^\d+\s*-\s*/, "").trim(); // "11 - INTENSIVE/CRITICAL CARE" -> "INTENSIVE/CRITICAL CARE"
const ymd = (s) => (/^\d{8}$/.test(String(s || "")) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const soql = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function txQuery(params, timeout = 10000) {
  const url = `${TX}?${new URLSearchParams({ $select: FIELDS.join(","), ...params })}`;
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`texas roster ${res.status}`);
  return res.json();
}

// "AYA Healthcare 5930 Cornerstone Court West San Diego CA" -> "AYA Healthcare"
export function employerName(s) {
  const raw = String(s || "").trim();
  if (!raw) return null;
  const name = raw.split(/\s+\d/)[0].replace(/[,\s-]+$/, "").trim() || raw;
  if (name.length < 3) return null;
  if (/[a-z]/.test(name)) return name;
  // All caps: title-case, keeping short acronyms ("PAM", "UT", "CHI").
  return name.split(/\s+/).map((w) => (w.length <= 3 && !/^(THE|OF|AND|FOR|AT)$/.test(w) ? w : title(w))).join(" ").replace(/\b(The|Of|And|For|At)\b/g, (m, _x, i) => (i ? m.toLowerCase() : m));
}

// "SOUTHERN ARKANSAS UNIVERSITY - BS" -> { school, degree }
function schoolOf(s) {
  const abroad = String(s || "").match(/^[A-Z]{2}99F\d*\s+(.+)$/i); // "HT99F00000 HAITI": trained abroad
  if (abroad) return { school: `Nursing school in ${title(abroad[1])}`, degree: null };
  const [school, degree] = String(s || "").split(/\s+-\s+(?=[A-Z]{2,4}$)/);
  return school ? { school: title(school).replace(/\bUt\b/g, "UT"), degree: degree || null } : null;
}

export function txToProfile(r, match = null) {
  const grad = ymd(r.graduation_date_from_nursing_school);
  const issued = ymd(r.texas_license_issuance_date);
  const since = grad || issued;
  const years = since ? Math.max(0, new Date().getFullYear() - Number(since.slice(0, 4))) : null;
  const position = title(label(r.primary_practice_position_type)).replace("Staff Nurse/General Duty", "Staff Nurse");
  const specialty = title(label(r.primary_specialty));
  const setting = title(label(r.primary_practice_setting));
  const employer = employerName(r.place_of_employment);
  const edu = schoolOf(r.name_of_basic_nursing_school);
  const county = title(r.county_of_residence);
  const aprn = r.current_advanced_practice_recognition === true;
  const roleTitle = [aprn ? "Advanced Practice Registered Nurse" : "Registered Nurse", position && !/^Other$/i.test(position) ? position : null].filter(Boolean).join(", ");
  const name = [r.first_name, r.middle_name ? `${r.middle_name[0]}.` : null, r.last_name].filter(Boolean).map((x) => (x.length <= 2 ? x : title(x))).join(" ");
  const employed = /^(1|2)\b/.test(String(r.employment_status || ""));
  return {
    id: `txrn-${r.license_number}`,
    full_name: name,
    job_title: roleTitle,
    job_company_name: employer,
    headline: ["RN", specialty && !/^Other$/i.test(specialty) ? specialty : null, setting && !/^Other$/i.test(setting) ? setting : null].filter(Boolean).join(" · "),
    location_name: county ? `${county} County, Texas, United States` : "Texas, United States",
    location_locality: null,
    location_region: "texas",
    location_country: "united states",
    inferred_years_experience: years,
    summary: `Registered nurse with a current Texas license${issued ? ` (issued ${issued.slice(0, 4)})` : ""}.${specialty && !/^Other$/i.test(specialty) ? ` Specialty: ${specialty}.` : ""}${setting && !/^Other$/i.test(setting) ? ` Setting: ${setting}.` : ""}${employed ? "" : " Not currently employed in nursing."}${r.current_board_action ? " Has a current board action on record." : ""} Lives in ${county || "Texas"} County.`,
    skills: [specialty, setting].filter((x) => x && !/^Other$/i.test(x)),
    experience: employer ? [{ is_primary: true, title: { name: roleTitle }, company: { name: employer }, start_date: null, location_names: [] }] : [],
    education: edu ? [{ school: { name: edu.school }, degrees: edu.degree ? [edu.degree] : [], majors: ["Nursing"], end_date: grad }] : [],
    _license: {
      source: "tx-bon",
      credential: aprn ? "APRN" : "RN",
      specialty: aprn ? "Advanced Practice Registered Nurse" : "Registered Nurse",
      licenses: [{ state: "TX", number: String(r.license_number), specialty: aprn ? "APRN" : "RN" }],
      status: /CURRENT/i.test(r.license_status || "") ? "Current" : title(r.license_status),
      expires: ymd(r.lincense_expiration_date),
      issued,
      board_action: r.current_board_action === true,
      practice: { site: employer, address: null, city: null, state: "TX", county, setting: setting || null, specialty: specialty || null },
      url: TX_VERIFY,
      since: issued,
      active: /CURRENT/i.test(r.license_status || ""),
    },
    _match: match,
  };
}

// Texas RNs living in the given counties: specialty matches first, then any, employed in
// nursing, no current board action, most recently updated first.
export async function findTexasRNs({ counties = [], specialties = [], aprn = false, limit = 40, exclude = new Set() }) {
  const cs = [...new Set(counties.map((c) => low(c).replace(/\s+county$/, "").toUpperCase()).filter(Boolean))].slice(0, 40);
  if (!cs.length) return [];
  const base = [
    `county_of_residence in (${cs.map(soql).join(",")})`,
    "(starts_with(employment_status, '1') OR starts_with(employment_status, '2'))",
    "current_board_action = false",
    aprn ? "current_advanced_practice_recognition = true" : null,
  ].filter(Boolean);
  const codes = specialties.map((s) => NURSING_SPECIALTIES[low(s)]).filter(Boolean);
  const passes = codes.length ? [[...base, `(${codes.map((c) => `starts_with(primary_specialty, ${soql(`${c} -`)})`).join(" OR ")})`], base] : [base];
  const out = new Map();
  for (const where of passes) {
    if (out.size >= limit) break;
    const rows = await txQuery({ $where: where.join(" AND "), $order: "date_of_last_update DESC", $limit: String(Math.min(400, limit * 4)) });
    for (const r of rows) {
      const id = `txrn-${r.license_number}`;
      if (!out.has(id) && !exclude.has(id)) out.set(id, r);
    }
  }
  // Spread across the list rather than only the most recent updates.
  const all = [...out.values()];
  const step = Math.max(1, Math.floor(all.length / limit));
  return all.filter((_, i) => i % step === 0).slice(0, limit);
}

// A Texas license for a candidate we already have: exactly one current RN with their name
// (and, when several, in their county).
export async function verifyTexasRN({ name, county }) {
  const parts = String(name || "").replace(/,.*$/, "").replace(/\b(dr|mr|mrs|ms|jr|sr|ii|iii|rn|bsn|msn)\.?\b/gi, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const rows = await txQuery({ $where: `upper(first_name) = ${soql(parts[0].toUpperCase())} AND upper(last_name) = ${soql(parts[parts.length - 1].toUpperCase())}`, $limit: "20" }, 6000);
  let pick = rows.length === 1 ? rows[0] : null;
  if (!pick && rows.length > 1 && county) {
    const inCounty = rows.filter((r) => low(r.county_of_residence) === low(county).replace(/\s+county$/, ""));
    if (inCounty.length === 1) pick = inCounty[0];
  }
  return pick ? txToProfile(pick)._license : null;
}
