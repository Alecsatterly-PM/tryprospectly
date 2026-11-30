const $ = (s) => document.querySelector(s);
const form = $("#jobForm");
const DRAFT_KEY = "sourcing-agent:draft";
const STAR_KEY = "sourcing-agent:starred";
const CREDITS_KEY = "sourcing-agent:credits";

// The workspace is saved per account on the server (boot.js loads it before this runs).
const STATE = window.__USER_STATE || {};
const STATE_NAMES = {
  [DRAFT_KEY]: "draft", "sourcing-agent:source": "source", "prospectly:ats": "ats",
  "sourcing-agent:weights": "weights", [STAR_KEY]: "starred", [CREDITS_KEY]: "credits", lastRunId: "lastRunId",
};
const pending = {};
let flushTimer = null;

let lastResult = null;
let feedback = {}; // reviewers' votes/comments from the job's shared link, by candidate id
let filter = "all";
// Candidates the recruiter added to this job's project, with their notes: id -> { note }.
let added = new Map();

function load(key, fallback) {
  const v = STATE[STATE_NAMES[key] || key];
  return v ?? fallback;
}
function save(key, val) {
  const name = STATE_NAMES[key] || key;
  STATE[name] = val ?? null;
  pending[name] = val ?? null;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushState, 800);
}
function flushState(keepalive = false) {
  clearTimeout(flushTimer);
  const body = { ...pending };
  if (!Object.keys(body).length) return;
  for (const k of Object.keys(pending)) delete pending[k];
  fetch("/api/me/state", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive })
    .then((r) => { if (!r.ok) Object.assign(pending, body, pending); })
    .catch(() => Object.assign(pending, body, pending));
}
addEventListener("pagehide", () => flushState(true));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushState(true); });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---- Draft persistence -----------------------------------------------------
function readForm() {
  const fd = new FormData(form);
  const job = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
  job.remote = job.arrangement === "remote";
  // A place typed but not yet turned into a tag still counts.
  const typed = document.getElementById("locEntry")?.value.trim();
  if (typed) job.location = [...splitPlaces(job.location), ...splitPlaces(typed)].slice(0, 5).join("; ");
  return job;
}
function restoreDraft() {
  const d = load(DRAFT_KEY, null);
  if (d) {
    if (d.remote && !d.arrangement) d.arrangement = "remote"; // drafts from the old form
    for (const [k, v] of Object.entries(d)) {
      const el = form.elements[k];
      if (el && el.type !== "checkbox" && typeof v === "string") el.value = v;
    }
  }
  syncSeg("#arrangementSeg", form.elements.arrangement.value || "onsite");
  syncSeg("#radiusSeg", form.elements.radius.value || "20");
  syncLocationsFromField();
}
const saveDraft = () => save(DRAFT_KEY, readForm());
form.addEventListener("input", saveDraft);
$("#clearBtn").addEventListener("click", () => {
  form.reset();
  save(DRAFT_KEY, null);
  save("sourcing-agent:source", null);
  save("lastRunId", null);
  syncSeg("#arrangementSeg", "onsite");
  syncSeg("#radiusSeg", "20");
  if (typeof locEntry !== "undefined") locEntry.value = "";
  syncLocationsFromField();
  showChooser();
});

// ---- Segmented controls & steppers -------------------------------------------
function syncSeg(sel, value) {
  document.querySelectorAll(`${sel} button`).forEach((b) => {
    const on = b.dataset.v === String(value);
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on);
  });
}
function bindSeg(sel, field) {
  $(sel).addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    form.elements[field].value = b.dataset.v;
    syncSeg(sel, b.dataset.v);
    renderLocTags();
    saveDraft();
  });
}
bindSeg("#arrangementSeg", "arrangement");
bindSeg("#radiusSeg", "radius");

// ---- Job locations -----------------------------------------------------------------
// A job can list several offices. Each is a tag labelled with what it covers (a commute
// radius for a city, the whole state, the whole country). The form keeps them in the
// `location` field joined with "; ", which is what the search reads.
const US_STATES = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut", de: "delaware",
  dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa",
  ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota",
  ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon",
  pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah",
  vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
};
const US_STATE_NAMES = new Set(Object.values(US_STATES));
const COUNTRIES = new Set(["united states", "usa", "us", "united states of america", "canada", "mexico", "united kingdom", "uk", "england",
  "scotland", "ireland", "germany", "france", "spain", "portugal", "italy", "netherlands", "belgium", "switzerland", "austria", "sweden",
  "norway", "denmark", "finland", "poland", "czech republic", "romania", "ukraine", "israel", "india", "pakistan", "philippines",
  "singapore", "japan", "south korea", "china", "hong kong", "taiwan", "australia", "new zealand", "brazil", "argentina", "colombia",
  "chile", "peru", "costa rica", "south africa", "nigeria", "kenya", "egypt", "united arab emirates", "uae", "saudi arabia", "turkey",
  "vietnam", "indonesia", "malaysia", "thailand"]);
const low = (x) => String(x || "").trim().toLowerCase();
const isState = (x) => US_STATE_NAMES.has(low(x)) || (/^[A-Za-z]{2}$/.test(String(x).trim()) && !!US_STATES[low(x)]);
const isCountry = (x) => COUNTRIES.has(low(x).replace(/\./g, ""));

// "City" / "State" / "Country" for one place as typed.
function placeLevel(place) {
  const parts = place.split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 1) return isCountry(parts[0]) ? "country" : isState(parts[0]) ? "state" : "city";
  if (parts.length === 2 && isState(parts[0]) && isCountry(parts[1])) return "state";
  return "city";
}

// Splits a pasted or imported location string into places: on ; | / "or" and new lines,
// and on commas between "City, ST" pairs ("San Francisco, CA, New York, NY").
function splitPlaces(text) {
  const out = [];
  for (const chunk of String(text || "").split(/\s*(?:;|\||\n|\s\/\s|\s+or\s+|\s+&\s+)\s*/i)) {
    const toks = chunk.split(",").map((t) => t.trim()).filter(Boolean);
    let cur = [];
    toks.forEach((t, i) => {
      cur.push(t);
      const next = toks[i + 1];
      // A place ends after its state (unless a country follows) or after a country. A state
      // name followed by a state abbreviation is a city ("New York, NY", "Washington, DC").
      const cityNamedLikeState = cur.length === 1 && next && (/^[A-Za-z]{2}$/.test(next) && isState(next) || low(next) === low(t));
      if (isCountry(t) || (isState(t) && !cityNamedLikeState && !(next && isCountry(next)))) { out.push(cur.join(", ")); cur = []; }
    });
    if (cur.length) out.push(cur.join(", "));
  }
  const seen = new Set();
  return out.filter((p) => !/^(remote|anywhere|multiple locations?)$/i.test(p) && !seen.has(low(p)) && seen.add(low(p))).slice(0, 12);
}

let locPlaces = [];
const locEntry = $("#locEntry");
function setLocations(list, { save: doSave = true } = {}) {
  locPlaces = list.slice(0, MAX_LOCATIONS);
  form.elements.location.value = locPlaces.join("; ");
  renderLocTags();
  if (doSave) saveDraft();
}
const MAX_LOCATIONS = 5;
let locDropped = [];
function commitLocEntry(text = locEntry.value) {
  const add = splitPlaces(text).filter((p) => !locPlaces.some((x) => low(x) === low(p)));
  locEntry.value = "";
  const all = [...locPlaces, ...add];
  locDropped = all.slice(MAX_LOCATIONS);
  if (add.length) setLocations(all);
  else updateLocationUI();
}
function renderLocTags() {
  const remote = form.elements.arrangement.value === "remote";
  const miles = form.elements.radius.value;
  const tag = { city: remote ? "City" : `${miles} mi`, state: remote ? "State" : "Whole state", country: remote ? "Country" : "Whole country" };
  $("#locTags").innerHTML = locPlaces.map((p, i) => `
    <li class="loc-tag lv-${placeLevel(p)}">
      <span class="lt-name">${esc(p)}</span><span class="lt-lv">${tag[placeLevel(p)]}</span>
      <button type="button" class="lt-x" data-i="${i}" aria-label="Remove ${esc(p)}">×</button>
    </li>`).join("");
  locEntry.placeholder = locPlaces.length ? "Add another" : remote ? "Country or region, e.g. United States" : "City, state or country";
  $("#locBox").classList.toggle("has-tags", locPlaces.length > 0);
  const full = locPlaces.length >= MAX_LOCATIONS;
  locEntry.classList.toggle("hidden", full);
  if (!full) locDropped = [];
  $("#locHint").textContent = full
    ? `${MAX_LOCATIONS} locations is the most one search covers${locDropped.length ? `, so ${locDropped.join("; ")} wasn't added` : ""}. Remove one to add another, or run a separate search.`
    : "More than one office? Add each one: press Enter or type ; between them.";
  $("#locHint").classList.toggle("hidden", !full && (locPlaces.length !== 1 || remote));
  updateLocationUI();
}
$("#locTags").addEventListener("click", (e) => {
  const b = e.target.closest(".lt-x");
  if (!b) return;
  setLocations(locPlaces.filter((_, i) => i !== Number(b.dataset.i)));
  locEntry.focus();
});
$("#locBox").addEventListener("click", (e) => { if (!e.target.closest("button")) locEntry.focus(); });
locEntry.addEventListener("keydown", (e) => {
  // A highlighted suggestion is picked by the typeahead instead.
  if ((e.key === "Enter" || e.key === "Tab") && document.querySelector(".loc-field .ta-item.on")) return;
  if (e.key === "Enter" && locEntry.value.trim()) { e.preventDefault(); commitLocEntry(); }
  else if (e.key === "Enter") e.preventDefault(); // never submits the search from here
  else if (e.key === "Backspace" && !locEntry.value && locPlaces.length) setLocations(locPlaces.slice(0, -1));
});
locEntry.addEventListener("input", (e) => {
  e.stopPropagation(); // the half-typed text isn't a location yet
  if (/[;|\n]/.test(locEntry.value)) commitLocEntry();
  else updateLocationUI();
});
locEntry.addEventListener("paste", (e) => {
  const text = e.clipboardData?.getData("text") || "";
  if (splitPlaces(text).length > 1) { e.preventDefault(); commitLocEntry(locEntry.value + text); }
});
locEntry.addEventListener("ta-pick", () => commitLocEntry());
locEntry.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== locEntry && locEntry.value.trim()) commitLocEntry(); }, 150));
// Spelling fixes, drafts and imports write the hidden field directly.
form.elements.location.addEventListener("input", () => syncLocationsFromField());
function syncLocationsFromField() {
  locPlaces = splitPlaces(form.elements.location.value).slice(0, MAX_LOCATIONS);
  form.elements.location.value = locPlaces.join("; ");
  renderLocTags();
}

// The plain-English line under the field: exactly who the search will match.
function updateLocationUI() {
  const mode = form.elements.arrangement.value;
  const remote = mode === "remote";
  const miles = form.elements.radius.value;
  const places = [...locPlaces, ...splitPlaces(locEntry.value)];
  $("#radiusField").classList.toggle("hidden", remote || (places.length > 0 && places.every((p) => placeLevel(p) !== "city")));
  $("#locLabel").textContent = remote ? "Country or region (optional)" : places.length > 1 ? "Office locations" : "Office location";
  const strong = (xs) => {
    const s = xs.map((x) => `<strong>${esc(x)}</strong>`);
    return s.length <= 1 ? s[0] || "" : `${s.slice(0, -1).join(", ")} or ${s.at(-1)}`;
  };
  const cities = places.filter((p) => placeLevel(p) === "city");
  const areas = places.filter((p) => placeLevel(p) !== "city");
  let note;
  if (remote) {
    note = places.length ? `Anyone who lives in ${strong(places)} can match. Location doesn't affect the score.` : "Anyone can match, wherever they live. Location doesn't affect the score.";
  } else if (!places.length) {
    note = `Candidates who live within <strong>${esc(miles)} miles</strong> of the office.`;
  } else {
    const bits = [];
    if (cities.length) bits.push(`within <strong>${esc(miles)} miles</strong> of ${strong(cities)}`);
    if (areas.length) bits.push(`anywhere in ${strong(areas)}`);
    note = `Matching people who live ${bits.join(", or ")}${mode === "hybrid" ? ", for a hybrid schedule" : ""}.`;
    if (places.length > 1) note += " Each person is scored against their nearest office.";
    if (cities.length) note += " Wider areas are only searched if there aren't enough.";
  }
  $("#locNote").innerHTML = note;
}

document.querySelectorAll(".stepper").forEach((st) => {
  const input = st.querySelector("input");
  st.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-d]");
    if (!b) return;
    const v = Math.min(Number(input.max), Math.max(Number(input.min), (Number(input.value) || 0) + Number(b.dataset.d)));
    input.value = v;
    saveDraft();
  });
});

restoreDraft();

// ---- Start: choose where the job comes from ---------------------------------------
const SOURCE_KEY = "sourcing-agent:source";
let currentSource = load(SOURCE_KEY, null);
let requisitions = [];

// Page steps: 1 Choose req -> 2 Refine brief -> 3 Review candidates.
const PAGE_STEPS = ["choose", "brief", "review"];
function setPageStep(step) {
  const idx = PAGE_STEPS.indexOf(step);
  // Drives the layout: steps 1-2 are a centered, focused column on desktop;
  // step 3 puts the brief on the left and results on the right.
  const main = document.querySelector("main.layout");
  const changed = main.dataset.step && main.dataset.step !== step;
  main.dataset.step = step;
  if (changed && matchMedia("(min-width: 981px)").matches) window.scrollTo({ top: 0, behavior: "smooth" });
  // Any step already reached can be clicked to go back (or forward again to results).
  const reachable = { choose: true, brief: !!currentSource && !!form.elements.title.value.trim(), review: !!lastResult };
  document.querySelectorAll("#pageSteps li").forEach((li, i) => {
    li.classList.toggle("done", i < idx);
    li.classList.toggle("active", i === idx);
    if (i === idx) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    const canGo = i !== idx && reachable[li.dataset.ps];
    li.classList.toggle("link", canGo);
    if (canGo) { li.setAttribute("role", "button"); li.tabIndex = 0; } else { li.removeAttribute("role"); li.removeAttribute("tabindex"); }
  });
}

function goToStep(step) {
  if (step === "choose") return showChooser();
  if (!currentSource) return;
  $("#startPanel").classList.add("hidden");
  $("#sourceBar").classList.remove("hidden");
  form.classList.remove("hidden");
  if (step === "review" && lastResult) return setPageStep("review");
  if (step === "brief") setPageStep("brief");
}
$("#pageSteps").addEventListener("click", (e) => {
  const li = e.target.closest("li.link");
  if (li) goToStep(li.dataset.ps);
});
$("#pageSteps").addEventListener("keydown", (e) => {
  const li = e.target.closest("li.link");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); goToStep(li.dataset.ps); }
});

// Header menu.
$("#menuBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const open = $("#menuPop").classList.toggle("hidden") === false;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".menu-wrap")) { $("#menuPop").classList.add("hidden"); $("#menuBtn").setAttribute("aria-expanded", "false"); }
});

function showChooser(tab) {
  $("#startPanel").classList.remove("hidden");
  $("#sourceBar").classList.add("hidden");
  form.classList.add("hidden");
  selectSourceTab(tab || "ats");
  setPageStep("choose");
  $("#empty h3").textContent = "Pick a job to get started";
  $("#empty p").textContent = "Pick one of your open jobs, import a job link, or write a new one. Each candidate comes back with a fit score, why they match, and what to ask them about.";
}
// The job header: hiring company logo, the job title, then where it came from
// ("Mercury · [Greenhouse mark] Greenhouse").
const ATS_DOMAINS = { greenhouse: "greenhouse.io", lever: "lever.co", ashby: "ashbyhq.com", smartrecruiters: "smartrecruiters.com",
  workable: "workable.com", recruitee: "recruitee.com", nexthustle: "nexthustle.com", workday: "workday.com", bamboohr: "bamboohr.com", jobvite: "jobvite.com" };
let companyDomain = null; // the hiring company's website, once found
const DOC_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>`;
function renderSourceBar(source) {
  const ats = /^From (.+?) on (.+)$/.exec(source.kind || "");
  const company = source.company || ats?.[1] || "";
  const atsKey = String(source.ref || "").split(":")[0];
  const host = (() => { try { return source.url ? new URL(source.url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } })();
  $("#sourceName").textContent = source.name;
  let sub;
  if (ats) {
    const ad = ATS_DOMAINS[atsKey] || ATS_DOMAINS[ats[2].toLowerCase()] || null;
    sub = `<span>${esc(company)}</span><span class="sk-dot">·</span><span class="sk-ats">${ad ? coLogo(ats[2], ad, "ats") : ""}${esc(ats[2])}</span>`;
  } else {
    sub = esc(source.kind || "");
  }
  $("#sourceKind").innerHTML = sub;
  companyDomain = null;
  const mark = $("#sourceMark");
  if (company) {
    mark.innerHTML = coLogo(company, null, "md src");
    const slug = String(source.ref || "").split(":")[1] || "";
    window.findCompanyDomain?.(company, slug).then((d) => {
      if (!d || currentSource !== source) return;
      companyDomain = d;
      mark.innerHTML = coLogo(company, d, "md src");
    });
  } else if (host && !/greenhouse|lever|ashby|workday|linkedin|indeed/i.test(host)) {
    mark.innerHTML = coLogo(host, host, "md src");
  } else {
    mark.innerHTML = `<span class="src-doc">${DOC_ICON}</span>`;
  }
}
function showForm(source) {
  // A different job means the last search's results no longer apply.
  // A different job means the last search's results no longer apply, and it's a new project.
  if (JSON.stringify(source) !== JSON.stringify(currentSource)) {
    save("lastRunId", null);
    save("projectId", crypto.randomUUID());
    added = new Map();
  }
  if (!load("projectId", null)) save("projectId", crypto.randomUUID());
  currentSource = source;
  save(SOURCE_KEY, source);
  renderSourceBar(source);
  $("#startPanel").classList.add("hidden");
  $("#sourceBar").classList.remove("hidden");
  form.classList.remove("hidden");
  updateLocationUI();
  setPageStep("brief"); // a newly chosen job starts at the brief, even if older results exist
  $("#empty h3").textContent = "Review the brief, then find candidates";
  $("#empty p").textContent = "Check the title, location and must-haves. Each candidate comes back with a fit score, why they match, and what to ask them about.";
}
function selectSourceTab(v) {
  syncSeg("#sourceSeg", v);
  for (const k of ["ats", "link", "new", "nh"]) $(`#src-${k}`).classList.toggle("hidden", k !== v);
  if (v === "nh") loadNh();
}
$("#sourceSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (b) selectSourceTab(b.dataset.v);
});
$("#changeSource").addEventListener("click", () => showChooser());
$("#editBrief").addEventListener("click", () => goToStep("brief"));

const FORM_FIELDS = ["title", "description", "experience", "location", "mustHaves", "niceToHaves", "exclusions", "company", "compensation"];
function fillForm(job) {
  for (const k of FORM_FIELDS) form.elements[k].value = job[k] || "";
  const mode = ["onsite", "hybrid", "remote"].includes(job.arrangement) ? job.arrangement : "onsite";
  form.elements.arrangement.value = mode;
  syncSeg("#arrangementSeg", mode);
  // Snap to the nearest radius option.
  const r = [10, 20, 30, 50].reduce((best, x) => (Math.abs(x - (job.radius || 20)) < Math.abs(best - (job.radius || 20)) ? x : best), 20);
  form.elements.radius.value = r;
  syncSeg("#radiusSeg", String(r));
  syncLocationsFromField();
  updateCost?.();
  saveDraft();
  // Let assist.js proofread what was just filled in.
  if (Object.values(job).some(Boolean)) document.dispatchEvent(new Event("job-prefilled"));
}

const fmtPosted = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
const ARR = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote" };
// ---- Your jobs: the company's careers site (public ATS job board), or sample reqs ---------
// The connection is remembered in this browser only.
const ATS_KEY = "prospectly:ats";
let atsConn = load(ATS_KEY, null); // { ats, atsName, company, companyName } or { sample: true }
let atsJobsList = [];
let atsFilterTimer = null;

const fmtAgo = (d) => {
  if (!d) return "";
  const days = Math.round((Date.now() - new Date(d + "T12:00:00")) / 864e5);
  return days <= 0 ? "Posted today" : days === 1 ? "Posted yesterday" : days < 31 ? `Posted ${days} days ago` : `Posted ${fmtPosted(d)}`;
};

const ATS_LOGOS = { greenhouse: "greenhouse.svg", lever: "lever.png", smartrecruiters: "smartrecruiters.png", ashby: "ashby.png", workable: "workable.png", recruitee: "recruitee.png" };
const atsLogo = (ats) => (ATS_LOGOS[ats] ? `<img class="ats-logo" src="/brand/ats/${ATS_LOGOS[ats]}" alt="" width="16" height="16" />` : "");

function renderJobList() {
  const list = $("#reqList");
  if (atsConn?.sample) {
    list.innerHTML = requisitions.map((q) => `
      <button type="button" class="req ${currentSource?.id === q.id ? "on" : ""}" data-id="${esc(q.id)}">
        <div class="req-top"><span class="req-title">${esc(q.title)}</span><span class="req-id">${esc(q.id)}</span></div>
        <div class="req-meta">${esc(q.location)} · ${ARR[q.arrangement] || ""} · ${esc(q.department)} · Posted ${fmtPosted(q.postedOn)}${q.openings > 1 ? ` · ${q.openings} openings` : ""}</div>
      </button>`).join("") || `<div class="muted sm">No open requisitions.</div>`;
    return;
  }
  list.innerHTML = atsJobsList.length
    ? atsJobsList.map((j) => `
      <button type="button" class="req ${currentSource?.ref === `${atsConn.ats}:${atsConn.company}:${j.id}` ? "on" : ""}" data-id="${esc(j.id)}">
        <div class="req-top"><span class="req-title">${esc(j.title)}</span></div>
        <div class="req-meta">${[esc(j.location), ARR[j.arrangement] || "", esc(j.department), fmtAgo(j.postedOn)].filter(Boolean).join(" · ")}</div>
      </button>`).join("")
    : `<div class="muted sm">${$("#atsFilter").value.trim() ? "No open jobs match that filter." : "No open jobs are posted right now."}</div>`;
}

function showAtsState() {
  const connected = !!atsConn;
  $("#atsConnect").classList.toggle("hidden", connected);
  $("#atsJobs").classList.toggle("hidden", !connected);
  if (!connected) return;
  if (atsConn.sample) {
    $("#atsCo").textContent = "Sample requisitions";
    $("#atsSub").textContent = "Demo data";
    $("#atsFilter").classList.add("hidden");
    $("#atsMore").classList.add("hidden");
    renderJobList();
    return;
  }
  $("#atsCo").textContent = atsConn.companyName;
  $("#atsFilter").classList.remove("hidden");
  loadAtsJobs();
}

async function loadAtsJobs() {
  const q = $("#atsFilter").value.trim();
  $("#atsSub").innerHTML = `${atsLogo(atsConn.ats)}${esc(atsConn.atsName)} · loading jobs…`;
  if (!atsJobsList.length) $("#reqList").innerHTML = `<div class="muted sm">Loading open jobs…</div>`;
  try {
    const params = new URLSearchParams({ ats: atsConn.ats, company: atsConn.company, q });
    const res = await fetch(`/api/ats/jobs?${params}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't load your jobs.");
    if ($("#atsFilter").value.trim() !== q) return; // a newer filter is on its way
    atsJobsList = data.jobs || [];
    const n = data.total;
    $("#atsSub").innerHTML = `${atsLogo(data.ats)}${esc(data.atsName)} · ${q ? `${n} matching` : `${n} open`} job${n === 1 ? "" : "s"}`;
    const more = $("#atsMore");
    more.classList.toggle("hidden", n <= atsJobsList.length);
    more.textContent = `Showing the ${atsJobsList.length} newest. Filter to find a specific job.`;
    renderJobList();
  } catch (e) {
    $("#atsSub").innerHTML = `${atsLogo(atsConn.ats)}${esc(atsConn.atsName)}`;
    $("#reqList").innerHTML = `<div class="note err">${esc(e.message)}</div>`;
  }
}

async function connectAts() {
  const board = $("#atsBoard").value.trim();
  const err = $("#atsError");
  if (!board) { $("#atsBoard").focus(); return; }
  err.classList.add("hidden");
  const btn = $("#atsConnectBtn");
  btn.disabled = true; btn.classList.add("loading"); btn.textContent = "Finding your jobs…";
  try {
    const res = await fetch(`/api/ats/jobs?${new URLSearchParams({ board })}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't find jobs on that site.");
    atsConn = { ats: data.ats, atsName: data.atsName, company: data.company, companyName: data.companyName };
    save(ATS_KEY, atsConn);
    atsJobsList = [];
    $("#atsFilter").value = "";
    showAtsState();
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove("hidden");
  } finally {
    btn.disabled = false; btn.classList.remove("loading"); btn.textContent = "Show my open jobs";
  }
}
$("#atsConnectBtn").addEventListener("click", connectAts);
$("#atsBoard").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); connectAts(); } });
$("#atsChange").addEventListener("click", () => {
  atsConn = null; atsJobsList = [];
  save(ATS_KEY, null);
  showAtsState();
  $("#atsBoard").focus();
});
$("#atsSampleBtn").addEventListener("click", () => { atsConn = { sample: true }; save(ATS_KEY, atsConn); showAtsState(); });
$("#atsFilter").addEventListener("input", () => {
  clearTimeout(atsFilterTimer);
  atsFilterTimer = setTimeout(loadAtsJobs, 300);
});

fetch("/api/workday/requisitions").then((r) => r.json()).then((data) => {
  requisitions = data.requisitions || [];
  if (atsConn?.sample) renderJobList();
}).catch(() => {});
showAtsState();

$("#reqList").addEventListener("click", async (e) => {
  const b = e.target.closest(".req");
  if (!b || b.classList.contains("loading")) return;
  if (atsConn?.sample) {
    const q = requisitions.find((x) => x.id === b.dataset.id);
    if (!q) return;
    fillForm(q);
    showForm({ kind: "Sample requisition", name: `${q.id} · ${q.title}`, id: q.id });
    return;
  }
  const j = atsJobsList.find((x) => x.id === b.dataset.id);
  if (!j || !atsConn) return;
  const meta = b.querySelector(".req-meta");
  const before = meta.innerHTML;
  b.classList.add("loading"); meta.textContent = "Reading the job…";
  document.querySelectorAll("#reqList .req").forEach((x) => { x.disabled = true; });
  try {
    const res = await fetch("/api/ats/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ats: atsConn.ats, company: atsConn.company, id: j.id }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't read that job.");
    fillForm(data.job);
    showForm({ kind: `From ${atsConn.companyName} on ${atsConn.atsName}`, name: data.job.title || j.title, ref: `${atsConn.ats}:${atsConn.company}:${j.id}`, url: data.source?.url || j.url || null, company: atsConn.companyName });
    renderJobList();
  } catch (err) {
    meta.innerHTML = `<span class="err-text">${esc(err.message)}</span>`;
    setTimeout(() => { meta.innerHTML = before; }, 4000);
  } finally {
    b.classList.remove("loading");
    document.querySelectorAll("#reqList .req").forEach((x) => { x.disabled = false; });
  }
});

async function runImport(payload, btn) {
  const err = $("#importError");
  err.classList.add("hidden");
  const label = btn.textContent;
  btn.disabled = true; btn.classList.add("loading"); btn.textContent = "Reading the job…";
  try {
    const res = await fetch("/api/import-job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't import that job.");
    fillForm(data.job);
    let host = "";
    try { host = new URL(data.source.url).hostname.replace(/^www\./, ""); } catch {}
    showForm({ kind: data.source.type === "link" ? `Imported from ${data.source.site || host || "link"}` : "Imported from pasted text", name: data.job.title || "Job posting", url: data.source.type === "link" ? data.source.url : null });
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove("hidden");
    if (payload.url) {
      openPaste(true);
      const ta = $("#importText");
      ta.classList.remove("flash"); void ta.offsetWidth; ta.classList.add("flash");
    }
  } finally {
    btn.disabled = false; btn.classList.remove("loading"); btn.textContent = label;
  }
}
$("#importBtn").addEventListener("click", () => {
  const url = $("#importUrl").value.trim();
  if (!url) { $("#importUrl").focus(); return; }
  runImport({ url: /^https?:\/\//i.test(url) ? url : `https://${url}` }, $("#importBtn"));
});
$("#importUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#importBtn").click(); } });
// "Paste the job description instead" opens the text box.
function openPaste(open) {
  $("#pastePanel").classList.toggle("hidden", !open);
  $("#pasteToggle").setAttribute("aria-expanded", String(open));
  $("#pasteToggle").classList.toggle("open", open);
  if (open) $("#importText").focus();
}
$("#pasteToggle").addEventListener("click", () => openPaste($("#pastePanel").classList.contains("hidden")));

// Pasting or dropping a link starts the import right away.
const looksLikeUrl = (t) => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(t.trim());
$("#importUrl").addEventListener("paste", () => setTimeout(() => { if (looksLikeUrl($("#importUrl").value)) $("#importBtn").click(); }, 0));
const drop = $("#importDrop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  const t = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").split("\n").find((l) => l && !l.startsWith("#")) || "";
  if (!looksLikeUrl(t)) return;
  $("#importUrl").value = t.trim();
  $("#importBtn").click();
});
$("#importTextBtn").addEventListener("click", () => {
  const text = $("#importText").value.trim();
  if (!text) { $("#importText").focus(); return; }
  runImport({ text }, $("#importTextBtn"));
});
$("#blankBtn").addEventListener("click", () => {
  fillForm({});
  showForm({ kind: "New job", name: "New requisition" });
  form.elements.title.focus();
});

// ---- Next Hustle: the recruiter's company jobs there, or any live job --------------------
let nhState = null; // { connected, companies }
const nhJobRow = (j) => `
  <button type="button" class="req" data-nh="${esc(j.id)}" data-co="${esc(j.company || "")}">
    <div class="req-top"><span class="req-title">${esc(j.title)}</span>${j.featured ? `<span class="req-id">Featured</span>` : ""}</div>
    <div class="req-meta">${[j.company, j.location, j.workplace && j.workplace !== "onsite" ? cap(j.workplace) : "", j.pay, j.postedAt ? fmtAgo(String(j.postedAt).slice(0, 10)) : ""].filter(Boolean).map(esc).join(" · ")}</div>
  </button>`;
const cap = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);
async function nhApi(qs = "", body) {
  const res = await fetch(`/api/me/nexthustle${qs}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "Something went wrong with Next Hustle.");
  return d;
}
function showNhState() {
  const on = !!nhState?.connected;
  $("#nhLoading").classList.add("hidden");
  $("#nhConnect").classList.toggle("hidden", on);
  $("#nhJobs").classList.toggle("hidden", !on);
}
let nhLoading = null;
async function loadNh(force, justConnected) {
  if (nhState && !force) return showNhState();
  if (nhLoading) return nhLoading;
  // Until we know, show neither "Connect" nor the jobs, so a slow answer never looks like a failed connection.
  $("#nhConnect").classList.add("hidden");
  $("#nhJobs").classList.add("hidden");
  $("#nhLoadingText").textContent = justConnected ? "Connected. Loading your Next Hustle jobs…" : "Checking your Next Hustle connection…";
  $("#nhLoading").classList.remove("hidden");
  nhLoading = loadNhNow().finally(() => { nhLoading = null; });
  return nhLoading;
}
async function loadNhNow() {
  // Show the last list straight away (if there is one), then swap in the fresh one.
  const cached = await nhApi("?view=jobs&cached=1").catch(() => null);
  if (cached?.cached) { nhState = cached; renderNh(); }
  try {
    nhState = await nhApi("?view=jobs");
  } catch (e) {
    if (cached?.cached) return;
    nhState = { connected: true, companies: [], error: e.message };
  }
  renderNh();
}
function renderNh() {
  if (!nhState.connected) return showNhState();
  const cos = nhState.companies || [];
  $("#nhSub").textContent = cos.length ? `Connected · ${cos.map((c) => c.name).join(", ")}` : "Connected";
  $("#nhCompanies").innerHTML = nhState.error
    ? `<p class="note err">${esc(nhState.error)}</p>`
    : cos.length
      ? cos.map((c) => `<div class="nh-co"><h4>${esc(c.name)}<span class="muted sm"> · ${c.total} open job${c.total === 1 ? "" : "s"}</span></h4><div class="req-list">${c.jobs.length ? c.jobs.map(nhJobRow).join("") : `<div class="muted sm">No open jobs right now.</div>`}</div></div>`).join("")
      : `<p class="muted sm nh-none">Your Next Hustle account isn't part of a company yet, so there are no company jobs to show. You can still search every live job below.</p>`;
  showNhState();
}
$("#nhConnectBtn").addEventListener("click", async (e) => {
  const btn = e.target;
  btn.disabled = true; btn.textContent = "Opening Next Hustle…";
  try {
    const { url } = await nhApi("", { action: "connect", back: "/app?new=1" });
    location.href = url;
  } catch (err) {
    $("#nhError").textContent = err.message; $("#nhError").classList.remove("hidden");
    btn.disabled = false; btn.textContent = "Connect Next Hustle";
  }
});
$("#nhDisconnect").addEventListener("click", async () => {
  if (!confirm("Disconnect Next Hustle? Jobs you already started keep their briefs. To remove Prospectly's access completely, also disconnect it in your Next Hustle settings.")) return;
  await nhApi("", { action: "disconnect" }).catch(() => {});
  nhState = { connected: false, companies: [] };
  showNhState();
});
async function nhSearch() {
  const q = $("#nhQ").value.trim();
  const co = $("#nhCo").value.trim();
  if (!q && !co) { $("#nhQ").focus(); return; }
  const btn = $("#nhSearchBtn");
  btn.disabled = true;
  $("#nhResults").innerHTML = `<p class="muted sm">Searching…</p>`;
  try {
    const d = await nhApi(`?q=${encodeURIComponent(q)}&company=${encodeURIComponent(co)}`);
    $("#nhUnderstood").textContent = d.understood?.length ? `Searching for ${d.understood.join(", ")} · ${d.total.toLocaleString()} live job${d.total === 1 ? "" : "s"}` : "";
    $("#nhUnderstood").classList.toggle("hidden", !d.understood?.length);
    $("#nhResults").innerHTML = d.jobs.length ? d.jobs.map(nhJobRow).join("") : `<div class="muted sm">No live jobs match. Try fewer words, a broader place, or check the company name's spelling.</div>`;
  } catch (err) {
    $("#nhResults").innerHTML = `<p class="note err">${esc(err.message)}</p>`;
  } finally { btn.disabled = false; }
}
$("#nhSearchBtn").addEventListener("click", nhSearch);
for (const id of ["#nhQ", "#nhCo"]) $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); nhSearch(); } });
$("#src-nh").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-nh]");
  if (!b || b.classList.contains("loading")) return;
  const meta = b.querySelector(".req-meta");
  const before = meta.innerHTML;
  b.classList.add("loading"); meta.textContent = "Reading the job…";
  $("#src-nh").querySelectorAll("[data-nh]").forEach((x) => { x.disabled = true; });
  try {
    const d = await nhApi("", { action: "import", id: b.dataset.nh });
    fillForm(d.job);
    const co = d.source.company || b.dataset.co || d.job.company || "";
    showForm({ kind: `From ${co || "a company"} on Next Hustle`, name: d.job.title || "Job", ref: `nexthustle:${b.dataset.nh}`, url: d.source.url || null, company: co });
  } catch (err) {
    meta.innerHTML = `<span class="err-text">${esc(err.message)}</span>`;
    setTimeout(() => { meta.innerHTML = before; }, 4000);
  } finally {
    b.classList.remove("loading");
    $("#src-nh").querySelectorAll("[data-nh]").forEach((x) => { x.disabled = false; });
  }
});
// Back from Next Hustle's consent page.
{
  const p = new URLSearchParams(location.search);
  const nh = p.get("nh");
  if (nh) {
    p.delete("nh");
    history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
    setTimeout(() => {
      if (nh === "connected") { nhState = null; syncSeg("#sourceSeg", "nh"); for (const k of ["ats", "link", "new", "nh"]) $(`#src-${k}`).classList.toggle("hidden", k !== "nh"); loadNh(true, true); return; }
      showChooser("nh");
      if (nh !== "connected") {
        const msg = { cancelled: "Connection cancelled. Nothing was shared.", expired: "That took too long. Try connecting again." }[nh] || "Couldn't connect Next Hustle. Try again.";
        $("#nhError").textContent = msg; $("#nhError").classList.remove("hidden");
      }
    }, 0);
  }
}

// Signed-in account (redirects to sign-up if needed).
window.prospectlyAuth?.requireUser().then((user) => {
  if (!user) return;
  const who = $("#menuWho");
  who.innerHTML = `<strong>${esc(user.profile?.full_name || user.email || "")}</strong>${esc(user.profile?.company || user.email || "")}`;
  who.classList.remove("hidden");
  $("#signOut").classList.remove("hidden");
});
$("#signOut").addEventListener("click", () => window.prospectlyAuth.signOut());

let restoring = false;
// From Jobs/Projects → "Search again": load that job's brief and keep using its project.
const againId = new URLSearchParams(location.search).get("project");
if (againId) {
  history.replaceState(null, "", "/app");
  fetch(`/api/me/projects?id=${encodeURIComponent(againId)}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((p) => {
      if (!p?.job) return showChooser();
      fillForm(p.job);
      showForm({ kind: p.job.sourceKind || "Job/project", name: p.title, ref: p.job.source || null, url: p.job.sourceUrl || null, project: p.id });
      save("projectId", p.id);
      added = new Map(Object.entries(p.shortlisted || {}).map(([k, v]) => [k, { note: v.note || "" }]));
    })
    .catch(() => showChooser());
}
// Resume where the recruiter left off: their job, and their last search if there was one.
const startNew = new URLSearchParams(location.search).has("new");
if (startNew) {
  history.replaceState(null, "", "/app");
  // A new job gets its own job, even when it starts from the same source as the last one.
  save("projectId", crypto.randomUUID());
  save("lastRunId", null);
  currentSource = null;
  save(SOURCE_KEY, null);
  showChooser("ats");
} else if (againId) {
  // the job's brief loads above
} else if (currentSource && form.elements.title.value) {
  showForm(currentSource);
} else showChooser();

async function resumeLastRun() {
  const id = load("lastRunId", null);
  if (!id) return;
  try {
    const res = await fetch(`/api/source/status?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) return;
    const run = await res.json();
    if (run.status === "running" && Date.now() - run.updatedAt < 5 * 60_000) {
      setRunning(true);
      try { await pollRun(id); } catch (err) { showError(err.message); } finally { setRunning(false); }
      return;
    }
    if (!run.events?.some((e) => e.type === "result")) return;
    restoring = true;
    $("#empty").classList.add("hidden");
    $("#progress").classList.remove("hidden");
    for (const evt of run.events) if (evt.type !== "status") handleEvent(evt);
  } catch {} finally { restoring = false; }
}

// What this search can spend, next to the Find button. Change opens the budget.
function updateCost() {
  const el = $("#runCost");
  if (!el) return;
  const n = Math.max(0, Math.min(100, Number(form.elements.maxNew.value) || 0));
  el.innerHTML = n
    ? `Unlocks up to <b>${n} new ${n === 1 ? "person" : "people"}</b> (${n} credit${n === 1 ? "" : "s"}) · <button type="button" class="text-btn" id="costChange">Change</button><span class="run-cost-sub">Searching and screening are free</span>`
    : `Uses no credits: only people already in your account · <button type="button" class="text-btn" id="costChange">Change</button>`;
}
form.addEventListener("input", (e) => { if (e.target.name === "maxNew") updateCost(); });
form.addEventListener("click", (e) => {
  if (e.target.closest(".stepper")) setTimeout(updateCost, 0);
  if (e.target.id === "costChange") {
    $("#searchSettings").open = true;
    $("#budgetBlock").scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => form.elements.maxNew.focus({ preventScroll: true }), 300);
  }
});
updateCost();

let SCORING = null;
const WEIGHTS_KEY = "sourcing-agent:weights";

function renderWeights(values) {
  $("#weights").innerHTML = SCORING.criteria.map((c) => `
    <label class="wrow" title="${esc(c.help)}"><span>${esc(c.label)}</span>
      <input type="range" min="0" max="50" step="1" data-w="${c.key}" value="${values[c.key] ?? SCORING.defaults[c.key]}" />
      <output>${values[c.key] ?? SCORING.defaults[c.key]}</output></label>`).join("");
  $("#penalty").textContent = SCORING.mustHavePenalty;
  updateWeightTotals();
}
function currentWeights() {
  const w = {};
  document.querySelectorAll("[data-w]").forEach((i) => (w[i.dataset.w] = Number(i.value)));
  return w;
}
function updateWeightTotals() {
  const w = currentWeights();
  const total = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  document.querySelectorAll(".wrow").forEach((row) => {
    const i = row.querySelector("input");
    row.querySelector("output").textContent = `${Math.round((Number(i.value) / total) * 100)}%`;
  });
  const top = SCORING.criteria.slice().sort((a, b) => w[b.key] - w[a.key]).slice(0, 2).map((c) => c.label.toLowerCase());
  $("#weightsSummary").textContent = `${top[0][0].toUpperCase()}${top[0].slice(1)} & ${top[1]} first`;
}
document.addEventListener("input", (e) => {
  if (!e.target.matches("[data-w]")) return;
  updateWeightTotals();
  save(WEIGHTS_KEY, currentWeights());
});
$("#resetWeights").addEventListener("click", () => { renderWeights(SCORING.defaults); save(WEIGHTS_KEY, null); });

(window.__configP || fetch("/api/config").then((r) => r.json())).then((c) => {
  SCORING = c.scoring;
  if (SCORING) renderWeights(load(WEIGHTS_KEY, null) || SCORING.defaults);
  const b = $("#modeBadge");
  if (c.demo) { b.textContent = "Demo data"; b.classList.remove("hidden"); }
  else if (!c.hasPdlKey || !c.hasAnthropicKey) {
    b.textContent = "Setup incomplete";
    b.title = "An API key is missing in the site settings.";
    b.classList.remove("hidden");
  }
}).catch(() => {});

// ---- Run the agent ---------------------------------------------------------
let confirmRareTitle = false;
form.elements.title.addEventListener("input", () => {
  if (confirmRareTitle) { confirmRareTitle = false; $("#runBtn").textContent = "Find candidates"; }
});
// Picking a suggested title or "Keep my title" also clears the pending confirmation.
document.addEventListener("click", (e) => {
  if (confirmRareTitle && e.target.closest(".tc-keep")) { confirmRareTitle = false; $("#runBtn").textContent = "Find candidates"; }
});
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  // Don't spend credits on a title almost nobody uses without one confirmation. The title
  // may have just been typed (Enter without leaving the field), so check it now if needed.
  let review = null;
  if (!confirmRareTitle && window.ensureTitleChecked) {
    const btn = $("#runBtn");
    btn.disabled = true;
    btn.textContent = "Checking title…";
    try { review = await window.ensureTitleChecked(); } finally { btn.disabled = false; btn.textContent = "Find candidates"; }
  }
  if (review && !confirmRareTitle) {
    confirmRareTitle = true;
    review.scrollIntoView({ behavior: "smooth", block: "center" });
    review.classList.remove("flash"); void review.offsetWidth; review.classList.add("flash");
    $("#runBtn").textContent = "Search anyway";
    return;
  }
  confirmRareTitle = false;
  const job = readForm();
  if (currentSource) {
    job.source = currentSource.ref || (currentSource.id ? `Workday ${currentSource.id}` : currentSource.kind);
    job.sourceKind = currentSource.kind;
    if (currentSource.url) job.sourceUrl = currentSource.url;
    if (currentSource.company) job.hiringCompany = currentSource.company;
    if (companyDomain) job.company_domain = companyDomain;
  }
  const mn = job.maxNew === "" || job.maxNew == null ? NaN : Number(job.maxNew);
  const options = { projectId: load("projectId", null), maxNew: Number.isFinite(mn) ? Math.max(0, Math.min(100, Math.round(mn))) : 10, shortlistSize: Number(job.shortlistSize) || 10, weights: SCORING ? currentWeights() : undefined };
  delete job.maxNew; delete job.shortlistSize; delete job.poolSize;

  setRunning(true);
  try {
    // Start the run in the background, then poll for progress. A run can take a few
    // minutes, longer than a single serverless request is allowed to stay open.
    const id = crypto.randomUUID();
    save("lastRunId", id);
    const res = await fetch("/api/source/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, job, options }),
    });
    if (!res.ok && res.status !== 202) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed (${res.status})`);
    }
    // Results arrive inside the job: it shows the search's progress, then the candidates.
    location.href = `/jobs?project=${encodeURIComponent(options.projectId)}&run=${encodeURIComponent(id)}`;
    return;
  } catch (err) {
    showError(err.message);
    setRunning(false);
  }
});

async function pollRun(id) {
  const started = Date.now();
  let seen = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const res = await fetch(`/api/source/status?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (res.status === 404) {
      if (Date.now() - started > 60_000) throw new Error("The sourcing run never started. Check the server logs.");
      continue;
    }
    if (!res.ok) throw new Error(`Status check failed (${res.status})`);
    const run = await res.json();
    for (const evt of run.events.slice(seen)) handleEvent(evt);
    seen = run.events.length;
    if (run.status !== "running") return;
    if (Date.now() - run.updatedAt > 5 * 60_000) throw new Error("The sourcing run stopped responding. Please try again.");
  }
}

const STEP_ORDER = ["plan", "search", "rank", "done"];
function setStep(step) {
  const idx = STEP_ORDER.indexOf(step);
  if (idx < 0) return;
  document.querySelectorAll("#steps li").forEach((li, i) => {
    li.classList.toggle("done", i < idx || step === "done");
    li.classList.toggle("active", i === idx && step !== "done");
  });
}

function setRunning(on) {
  $("#runBtn").disabled = on;
  $("#runBtn").textContent = on ? "Searching…" : "Find candidates";
  if (on) {
    $("#empty").classList.add("hidden");
    $("#error").classList.add("hidden");
    $("#planBox").classList.add("hidden");
    $("#resultsHead").classList.add("hidden");
    $("#viewSeg").classList.add("hidden");
    $("#insights").classList.add("hidden");
    $("#insights").innerHTML = "";
    $("#cards").innerHTML = "";
    $("#progressLog").innerHTML = "";
    $("#progressTitle").textContent = "Reading your brief…";
    $("#progress").classList.remove("hidden", "done");
    setStep("plan");
    setPageStep("review"); // desktop: brief moves to the left, progress and results on the right
    // On phones the results are below the form: take the recruiter there.
    if (matchMedia("(max-width: 980px)").matches) $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function log(msg) {
  const li = document.createElement("li");
  li.textContent = msg;
  $("#progressLog").appendChild(li);
}

function handleEvent(evt) {
  switch (evt.type) {
    case "status":
      $("#progressTitle").textContent = evt.message;
      if (evt.step) setStep(evt.step);
      if (evt.step !== "rank" || evt.message.startsWith("Screening")) log(evt.message);
      break;
    case "plan":
      log(`Search plan ready: ${evt.plan.title_variants.length} job titles${evt.plan.domain?.name ? `, ${evt.plan.domain.companies.length} ${evt.plan.domain.name} companies` : ""}.`);
      renderPlan(evt.plan, []);
      break;
    case "search":
      if (evt.returned) log(`Found ${evt.returned} candidates: ${evt.label}.`);
      break;
    case "result":
      lastResult = evt;
      // Follow the project this search was actually saved to.
      if (evt.account?.projectId) save("projectId", evt.account.projectId);
      setPageStep("review");
      setStep("done");
      $("#progress").classList.add("done");
      $("#progressTitle").textContent = `Done in ${(evt.stats.ms / 1000).toFixed(0)} seconds`;
      renderPlan(evt.plan, evt.queries || []);
      loadProjectShortlist();
      // The live balance comes from the server; a restored (older) search must never overwrite it.
      if (evt.account && !restoring) refreshCredits();
      renderResults();
      if (!restoring && matchMedia("(max-width: 980px)").matches) $("#resultsHead").scrollIntoView({ behavior: "smooth", block: "start" });
      break;
    case "error":
      showError(evt.message);
      break;
  }
}

function showError(msg) {
  $("#progress").classList.add("hidden");
  const el = $("#error");
  el.textContent = msg;
  el.classList.remove("hidden");
}

// ---- Plan panel ------------------------------------------------------------
function chips(arr, cls = "") {
  return arr?.length ? `<div class="chips">${arr.map((x) => `<span class="chip ${cls}">${esc(x)}</span>`).join("")}</div>` : `<span class="muted">—</span>`;
}
function renderPlan(plan, queries) {
  const loc = plan.location || {};
  const locStrs = [loc, ...(loc.others || [])].map((l) => [l.locality, l.region, l.country].filter(Boolean).join(", ")).filter(Boolean)
    .map((x) => x + (loc.remote_ok ? " · remote OK" : ""));
  const yrs = plan.min_years_experience != null || plan.max_years_experience != null
    ? `${plan.min_years_experience ?? 0}${plan.max_years_experience != null ? "–" + plan.max_years_experience : "+"} yrs` : "any";
  $("#planSummary").textContent = plan.role_summary;
  $("#planBody").innerHTML = `
    <p>${esc(plan.explanation)}</p>
    <div class="plan-grid">
      <div><h4>Titles searched</h4>${chips(plan.title_variants, "acc")}</div>
      <div><h4>Must-have skills</h4>${chips(plan.must_have_skills, "acc")}</div>
      <div><h4>Nice-to-have skills</h4>${chips(plan.nice_to_have_skills)}</div>
      <div><h4>Seniority · Experience</h4>${chips([...plan.seniority_levels, yrs])}</div>
      <div><h4>Location</h4>${chips(locStrs.length ? locStrs : ["anywhere"])}</div>
      <div><h4>Industries</h4>${chips(plan.industries)}</div>
      ${plan.domain?.name ? `<div style="grid-column:1/-1"><h4>${esc(plan.domain.name)} experience${plan.domain.required ? " (required)" : ""}: people who worked at</h4>${chips(plan.domain.companies)}</div>` : ""}
      <div><h4>Excluded</h4>${chips([...plan.exclude_titles, ...plan.exclude_companies])}</div>
      <div><h4>Screening criteria</h4><ol style="margin:0;padding-left:18px">${plan.evaluation_criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ol></div>
    </div>
    ${queries.length ? `<div class="queries"><h4>Search queries</h4>${queries.map((q) => `
      <details><summary>${esc(q.label)}: ${q.returned} pulled of ${q.total.toLocaleString()} matches</summary>
      <pre>${esc(JSON.stringify(q.query, null, 2))}</pre></details>`).join("")}</div>` : ""}`;
  $("#planBox").classList.remove("hidden");
}

// ---- Results ---------------------------------------------------------------
document.querySelectorAll("#filterSeg button").forEach((b) =>
  b.addEventListener("click", () => {
    filter = b.dataset.f;
    document.querySelectorAll("#filterSeg button").forEach((x) => x.classList.toggle("on", x === b));
    renderResults();
  }),
);

// Shortlist / Market insights switch.
let view = "shortlist";
function setView(v) {
  view = v;
  syncSeg("#viewSeg", v);
  const ins = v === "insights";
  $("#insights").classList.toggle("hidden", !ins);
  $("#cards").classList.toggle("hidden", ins);
  $("#resultsHead").classList.toggle("hidden", ins);
}
$("#shareBtn").addEventListener("click", () => {
  const pid = lastResult?.account?.projectId || load("projectId", null);
  if (pid) window.openShareFeedback?.(pid, form.elements.title?.value || "");
});
$("#viewSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (b) setView(b.dataset.v);
});

document.addEventListener("credits-changed", (e) => showCredits(e.detail.balance));
// The recruiter's own credit balance (1 credit per new candidate).
function showCredits(n) {
  const p = $("#creditsPill");
  p.textContent = `${n.toLocaleString()} credit${n === 1 ? "" : "s"}`;
  p.classList.toggle("low", n < 5);
  p.classList.remove("hidden");
  const sc = document.getElementById("shellCredits"); // the menu's balance
  if (sc) sc.textContent = n.toLocaleString();
  $("#creditHint").innerHTML = `1 credit per new candidate · <b>${n.toLocaleString()} left</b> (<button type="button" class="text-btn inline-buy" onclick="window.openBuyCredits && window.openBuyCredits()">buy more</button>). Candidates already in your account are free; set 0 to only see those.`;
}
// Always the account's current balance, straight from the server.
function refreshCredits() {
  return fetch("/api/me/account", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((a) => { if (a) showCredits(a.balance); }).catch(() => {});
}
refreshCredits();
// Coming back to the tab (e.g. from Stripe checkout or another tab): show the latest balance.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshCredits(); });

function renderResults() {
  if (!lastResult) return;
  const { shortlist, stats } = lastResult;
  $("#resultsHead").classList.remove("hidden");
  $("#viewSeg").classList.remove("hidden");
  window.renderInsights?.($("#insights"), lastResult.insights);
  setView(view);
  if (!shortlist.length) {
    $("#resultsTitle").textContent = "No candidates found";
    $("#resultsStats").innerHTML = `<span class="muted">Try a broader title, a bigger radius, or fewer must-haves.</span>`;
    $("#cards").innerHTML = "";
    return;
  }
  const c = stats.counts;
  const mc = stats.matchCount;
  $("#resultsTitle").textContent = `${shortlist.length} ${shortlist.length === 1 ? "candidate" : "candidates"}`;
  const used = lastResult.account?.charged ?? stats.newForAccount ?? 0;
  const bits = [
    mc ? `best of ${mc.total.toLocaleString()} ${mc.total === 1 ? "match" : "matches"}` : "",
    c.strong ? `${c.strong} strong` : "",
    `${used} ${used === 1 ? "credit" : "credits"} used`,
    stats.calibratedWith ? `scored using your team's feedback on ${stats.calibratedWith.yes + stats.calibratedWith.no} earlier candidate${stats.calibratedWith.yes + stats.calibratedWith.no === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  $("#resultsStats").innerHTML = `<span class="muted">${esc(bits.join(" · ").replace(/^./, (m) => m.toUpperCase()))}</span>`;
  const items = shortlist.filter((s) =>
    filter === "all" ? true : filter === "added" ? added.has(s.profile.id) : s.evaluation.verdict === filter);
  $("#cards").innerHTML = items.length ? items.map(cardHtml).join("") : `<p class="muted" style="padding:0 6px">No candidates in this filter.</p>`;
}

const LOC_HELP = {
  home: "Where they live",
  "home (verified by search)": "Where they live. The exact address isn't available, but the search confirmed they live in this area.",
  "current job": "Location of their current role. Their home location isn't available.",
  "country only": "Only the country is available.",
};

function fmtDate(d) {
  if (!d) return "";
  if (d === "present") return "Present";
  const [y, m] = String(d).split("-");
  return m ? new Date(+y, +m - 1).toLocaleString(undefined, { month: "short", year: "numeric" }) : y;
}

const ICON = {
  pin: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  clock: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  building: '<svg class="ico" viewBox="0 0 24 24"><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3"/></svg>',
  plus: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  mail: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/></svg>',
  check: '<svg class="ico" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  star: '<svg class="ico" viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  starOn: '<svg class="ico fill" viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  link: '<svg class="ico" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
};
// Shortlist on a result card; once further along (you marked them contacted or replied), the
// button shows that stage.
let stageMap = {};
const STAGE_LABEL = { shortlisted: "Shortlisted", contacted: "Contacted", replied: "Replied" };
const addBtn = (on, id) => (on ? `${ICON.check}${STAGE_LABEL[stageMap[id]] || "Shortlisted"}` : `${ICON.plus}Shortlist`);

function cardHtml(s) {
  const { evaluation: e, profile: p, contact: ct } = s;
  const inProject = added.has(p.id);
  const note = added.get(p.id)?.note || "";
  const links = [
    ct.linkedin && `<a class="text-link" href="${esc(ct.linkedin)}" target="_blank" rel="noopener">LinkedIn ↗</a>`,
    ct.github && `<a class="text-link" href="${esc(ct.github)}" target="_blank" rel="noopener">GitHub ↗</a>`,
  ].filter(Boolean).join("");
  const unverified = p.location_source && p.location_source !== "home" && p.location_source !== "home (verified by search)";
  return `
  <article class="card" data-id="${esc(p.id)}">
    <div class="card-main">
      <div class="score-col">
        <button type="button" class="score v-${e.verdict}" style="--p:${e.fit_score}" data-act="score" aria-label="Fit score ${e.fit_score} out of 100. See how it was scored"><span>${e.fit_score}</span></button>
        <button type="button" class="score-link" data-act="score">Why ${e.fit_score}?</button>
      </div>
      <div>
        <div class="name-row">
          <span class="rank">${s.rank}</span>
          <span class="name">${esc(p.name)}</span>
          <span class="verdict ${e.verdict}">${e.verdict}</span>
          ${e.meets_must_haves ? "" : `<span class="tag warn" title="Doesn't clearly meet one of your must-haves">Missing a must-have</span>`}
          ${window.licenseBadge?.(p.license) || ""}
          ${window.ghBadge?.(s.github) || ""}
          ${window.feedbackChip?.(feedback[p.id]) || ""}
        </div>
        <div class="role">${esc(p.title || "—")}${p.company ? ` · <span class="co-name">${window.coLogo?.(p.company, p.company_domain) || ""}${window.orgLink ? window.orgLink(p.company, p.company_linkedin, p.company_domain, true) : `<strong>${esc(p.company)}</strong>`}</span>` : ""}</div>
        <div class="meta">
          ${p.location ? `<span title="${esc(LOC_HELP[p.location_source] || "")}">${ICON.pin}${esc(p.location)}${unverified ? ` <span class="loc-src">(${esc(p.location_source)})</span>` : ""}</span>` : ""}
          ${p.years_experience != null ? `<span ${p.years_estimated ? `title="Estimated from their earliest job"` : ""}>${ICON.clock}${p.years_estimated ? "~" : ""}${p.years_experience} yrs</span>` : ""}
          ${p.company_industry ? `<span>${ICON.building}${esc(p.company_industry)}</span>` : ""}
        </div>
        ${window.careerStrip?.((() => { const seen = new Set([String(p.company || "").toLowerCase()]), out = []; for (const x of p.experience || []) { const k = String(x.company || "").toLowerCase(); if (!x.company || seen.has(k)) continue; seen.add(k); out.push({ c: x.company, d: x.company_domain || null }); if (out.length === 4) break; } return out; })()) || ""}
        ${e.headline ? `<div class="why"><div class="headline">${esc(e.headline)}</div></div>` : ""}
        <div class="card-foot">
          <button class="reach" data-act="reach" title="Get contact info and draft a message">${ICON.mail}Reach out</button>
          <button class="add-proj ${inProject ? "on" : ""}" data-act="add" title="${inProject ? "Remove from the shortlist" : "Shortlist for this job"}">${addBtn(inProject, p.id)}</button>
          <span class="grow"></span>
          ${links}
          <button class="text-btn more" data-act="details" aria-expanded="false">Full profile<span class="chev" aria-hidden="true"></span></button>
        </div>
      </div>
    </div>
    <div class="card-note ${inProject ? "" : "hidden"}">
      <div class="note-head">
        <span class="note-added">${ICON.check}Shortlisted for this job · <a href="/jobs?project=${encodeURIComponent(lastResult?.account?.projectId || load("projectId", "") || "")}">Open job</a></span>
        <span class="note-status muted sm" aria-live="polite"></span>
      </div>
      ${note ? "" : `<button type="button" class="text-btn note-open" data-act="note-open">+ Add a note</button>`}
      <textarea id="note-${esc(p.id)}" class="note-input${note ? "" : " hidden"}" rows="1" maxlength="1000" aria-label="Note for your project (optional)" placeholder="Add a note for later (optional), e.g. strong payments background">${esc(note)}</textarea>
      <button type="button" class="text-btn note-save hidden" data-act="note">Save note</button>
    </div>
    <div class="card-details hidden">
      ${detailsHtml(p, ct)}
      ${s.github?.found ? `<h5>GitHub activity</h5>${window.ghBlock(s.github)}` : ""}
      ${feedback[p.id]?.comments?.length ? `<h5>Feedback from your team</h5>${window.feedbackBlock(feedback[p.id])}` : ""}
    </div>
  </article>`;
}

function detailsHtml(p, ct) {
  const contact = [...ct.emails.map((m) => `<a href="mailto:${esc(m)}">${esc(m)}</a>`), ...ct.phones.map(esc)];
  return `
    ${p.license ? `<h5>License</h5>${window.licenseBlock(p.license)}` : ""}
    ${p.headline && !p.license ? `<h5>Headline</h5><div>${esc(p.headline)}</div>` : ""}
    ${p.summary && !String(p.id).match(/^(npi|txrn)-/) ? `<h5>Summary</h5><div>${esc(p.summary)}</div>` : ""}
    <h5>Experience</h5>
    ${p.experience.length ? `<ul class="timeline logos">${p.experience.map((x) => `
      <li>${window.coLogo?.(x.company || "?", x.company_domain, "md") || ""}<div><div><strong>${esc(x.title || "—")}</strong>${x.company ? ` · ${window.orgLink ? window.orgLink(x.company, x.company_linkedin, x.company_domain) : esc(x.company)}` : ""}</div>
      <div class="when">${x.location ? `${esc(x.location)} · ` : ""}${fmtDate(x.start)}${x.start || x.end ? " – " : ""}${fmtDate(x.end)}${x.company_size ? ` · ${esc(x.company_size)} employees` : ""}</div>
      ${x.summary ? `<div class="sum">${esc(x.summary)}</div>` : ""}</div></li>`).join("")}</ul>` : `<span class="muted">Not listed</span>`}
    <h5>Education</h5>
    ${p.education.length ? p.education.map((x) => `<div class="edu-row">${window.coLogo?.(x.school, x.school_domain) || ""}<span>${x.school && window.orgLink ? window.orgLink(x.school, x.school_linkedin, x.school_domain) : esc(x.school || "—")}${x.degrees.length || x.majors.length ? ` · ${esc([...x.degrees, ...x.majors].join(", "))}` : ""}${x.end ? ` <span class="muted">(${esc(fmtDate(x.end))})</span>` : ""}</span></div>`).join("") : `<span class="muted">Not listed</span>`}
    <h5>Skills</h5>${chips(p.skills)}
    <h5>Contact</h5><div class="contact">${contact.length ? contact.join(" · ") : `<span class="muted">Use Reach out to unlock their personal email or mobile</span>`}</div>`;
}

// Open or close a card's full profile.
function toggleDetails(card, open) {
  const d = card.querySelector(".card-details");
  const show = open ?? d.classList.contains("hidden");
  d.classList.toggle("hidden", !show);
  card.classList.toggle("open", show);
  const btn = card.querySelector('[data-act="details"]');
  btn.innerHTML = `${show ? "Hide profile" : "Full profile"}<span class="chev" aria-hidden="true"></span>`;
  btn.setAttribute("aria-expanded", String(show));
}

$("#cards").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) {
    // Tapping anywhere else on the card's summary opens the full profile. Links, form fields,
    // the note box and text being selected are left alone.
    const card = e.target.closest(".card");
    if (!card || !e.target.closest(".card-main")) return;
    if (e.target.closest("a, input, textarea, select, label, .card-note")) return;
    if (String(window.getSelection?.() || "").trim()) return;
    toggleDetails(card);
    return;
  }
  const card = btn.closest(".card");
  const id = card.dataset.id;
  if (btn.dataset.act === "score") {
    const s = lastResult?.shortlist.find((x) => x.profile.id === id);
    if (s) window.openFitScore?.({ name: s.profile.name, job: lastResult?.job?.title || form.elements.title.value, evaluation: s.evaluation, foundBy: s.profile.found_by });
  } else if (btn.dataset.act === "details") {
    toggleDetails(card);
  } else if (btn.dataset.act === "reach") {
    const s = lastResult?.shortlist.find((x) => x.profile.id === id);
    if (s) window.openReachOut?.({ candidateId: id, projectId: lastResult?.account?.projectId || load("projectId", null), name: s.profile.name, title: s.profile.title, company: s.profile.company, linkedin: s.contact?.linkedin, contact: s.contact });
  } else if (btn.dataset.act === "add") {
    toggleInProject(card, id, btn);
  } else if (btn.dataset.act === "note-open") {
    btn.remove();
    const ta = card.querySelector(".note-input");
    ta.classList.remove("hidden");
    ta.focus();
  } else if (btn.dataset.act === "note") {
    saveNote(card, id);
  }
});

// ---- Add to project ----------------------------------------------------------------
async function projectCall(body) {
  const res = await fetch("/api/me/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: lastResult?.account?.projectId || load("projectId", null), ...body }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Couldn't update the project.");
  return data;
}
async function toggleInProject(card, id, btn) {
  const on = !added.has(id);
  btn.disabled = true;
  try {
    await projectCall({ candidateId: id, add: on });
    if (on) { added.set(id, { note: "" }); stageMap[id] = "shortlisted"; } else { added.delete(id); delete stageMap[id]; }
    btn.classList.toggle("on", on);
    btn.innerHTML = addBtn(on, id);
    btn.title = on ? "Remove from the shortlist" : "Shortlist for this job";
    const noteBox = card.querySelector(".card-note");
    noteBox.classList.toggle("hidden", !on);
    // The note stays a one-line "+ Add a note" until they want it.
    updateAddedCount();
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
}
async function saveNote(card, id) {
  const ta = card.querySelector(".card-note textarea");
  const status = card.querySelector(".note-status");
  status.textContent = "Saving…";
  try {
    await projectCall({ candidateId: id, add: true, note: ta.value });
    added.set(id, { note: ta.value.trim() });
    status.textContent = ta.value.trim() ? "Note saved" : "";
    card.querySelector(".note-save")?.classList.add("hidden");
  } catch (err) {
    status.textContent = err.message;
  }
}
// The note field grows with its text; "Save note" only shows once something's typed.
const fitNote = (ta) => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight}px`; };
$("#cards").addEventListener("input", (e) => {
  const ta = e.target.closest(".card-note textarea");
  if (!ta) return;
  fitNote(ta);
  const card = ta.closest(".card");
  card.querySelector(".note-save").classList.toggle("hidden", (added.get(card.dataset.id)?.note || "") === ta.value.trim());
  card.querySelector(".note-status").textContent = "";
});
// Saving on blur too, so a typed note is never lost.
$("#cards").addEventListener("focusout", (e) => {
  const ta = e.target.closest(".card-note textarea");
  if (!ta) return;
  const card = ta.closest(".card");
  if ((added.get(card.dataset.id)?.note || "") !== ta.value.trim()) saveNote(card, card.dataset.id);
});
function updateAddedCount() {
  const b = document.querySelector('#filterSeg button[data-f="added"]');
  if (b) b.textContent = added.size ? `Shortlisted (${added.size})` : "Shortlisted";
}
// Who's already in this job's project (e.g. after coming back to it).
async function loadProjectShortlist() {
  const pid = lastResult?.account?.projectId || load("projectId", null);
  if (!pid) return;
  try {
    const res = await fetch(`/api/me/projects?id=${encodeURIComponent(pid)}`, { cache: "no-store" });
    if (!res.ok) return;
    const proj = await res.json();
    added = new Map(Object.entries(proj.shortlisted || {}).map(([k, v]) => [k, { note: (proj.notes || {})[k] ?? v.note ?? "" }]));
    stageMap = proj.stages || {};
    feedback = proj.feedback || {};
    updateAddedCount();
    if (lastResult) renderResults();
  } catch {}
}

// Reach out asked "Sent it? Mark as contacted" and the recruiter said yes.
document.addEventListener("outreach-sent", async (e) => {
  const { candidateId } = e.detail || {};
  if (!candidateId || !lastResult) return;
  try {
    await projectCall({ candidateId, stage: "contacted" });
    added.set(candidateId, added.get(candidateId) || { note: "" });
    stageMap[candidateId] = "contacted";
    updateAddedCount();
    renderResults();
  } catch {}
});

// ---- CSV export ------------------------------------------------------------
$("#exportBtn").addEventListener("click", () => {
  if (!lastResult?.shortlist.length) return;
  const cols = ["Rank", "Name", "Score", "Verdict", "Meets must-haves", "Title", "Company", "Location", "Years exp", "Why", "Strengths", "Gaps", "LinkedIn", "Emails", "Stage", "Note"];
  const rows = lastResult.shortlist.map(({ rank, evaluation: e, profile: p, contact: c }) => [
    rank, p.name, e.fit_score, e.verdict, e.meets_must_haves ? "yes" : "no", p.title, p.company, p.location,
    p.years_experience, e.rationale, e.strengths.join("; "), e.gaps.join("; "), c.linkedin, c.emails.join("; "),
    added.has(p.id) ? (STAGE_LABEL[stageMap[p.id]] || "Shortlisted") : "", added.get(p.id)?.note || "",
  ]);
  const csv = [cols, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `shortlist-${(form.elements.title.value || "role").toLowerCase().replace(/\W+/g, "-")}.csv`;
  a.click();
});
