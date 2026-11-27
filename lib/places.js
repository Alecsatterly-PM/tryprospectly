// Splits a job's location text into separate places: "San Francisco, CA; New York, NY",
// "Portland, OR, Seattle, WA", "Toronto, Canada / London, UK". Mirrors splitPlaces in
// public/app.js, which builds the same list as tags on the form.
export const US_STATES = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut", de: "delaware",
  dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa",
  ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota",
  ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon",
  pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah",
  vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
};
const STATE_NAMES = new Set(Object.values(US_STATES));
const COUNTRIES = new Set(["united states", "usa", "us", "united states of america", "canada", "mexico", "united kingdom", "uk", "england",
  "scotland", "ireland", "germany", "france", "spain", "portugal", "italy", "netherlands", "belgium", "switzerland", "austria", "sweden",
  "norway", "denmark", "finland", "poland", "czech republic", "romania", "ukraine", "israel", "india", "pakistan", "philippines",
  "singapore", "japan", "south korea", "china", "hong kong", "taiwan", "australia", "new zealand", "brazil", "argentina", "colombia",
  "chile", "peru", "costa rica", "south africa", "nigeria", "kenya", "egypt", "united arab emirates", "uae", "saudi arabia", "turkey",
  "vietnam", "indonesia", "malaysia", "thailand"]);
const low = (x) => String(x || "").trim().toLowerCase();
const isState = (x) => STATE_NAMES.has(low(x)) || (/^[A-Za-z]{2}$/.test(String(x).trim()) && !!US_STATES[low(x)]);
const isCountry = (x) => COUNTRIES.has(low(x).replace(/\./g, ""));

export function splitPlaces(text) {
  const out = [];
  for (const chunk of String(text || "").split(/\s*(?:;|\||\n|\s\/\s|\s+or\s+|\s+&\s+)\s*/i)) {
    const toks = chunk.split(",").map((t) => t.trim()).filter(Boolean);
    let cur = [];
    toks.forEach((t, i) => {
      cur.push(t);
      const next = toks[i + 1];
      const cityNamedLikeState = cur.length === 1 && next && ((/^[A-Za-z]{2}$/.test(next) && isState(next)) || low(next) === low(t));
      if (isCountry(t) || (isState(t) && !cityNamedLikeState && !(next && isCountry(next)))) { out.push(cur.join(", ")); cur = []; }
    });
    if (cur.length) out.push(cur.join(", "));
  }
  const seen = new Set();
  return out.filter((p) => !/^(remote|anywhere|multiple locations?)$/i.test(p) && !seen.has(low(p)) && seen.add(low(p))).slice(0, 5);
}
