// GitHub activity for candidates who have a GitHub profile (the link comes with their PDL record).
// One GraphQL call per person, cached for a week in a shared store, so the same person is only
// looked up once a week whoever views them. Public data only; free (no credits).
//
// Needs GITHUB_TOKEN: a GitHub token with no extra permissions (public data only). Without it,
// profiles still show the GitHub link, just not the activity summary.

const CACHE_DAYS = 7;
const QUERY = `query($login: String!) {
  user(login: $login) {
    login name url createdAt bio
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100, orderBy: { field: PUSHED_AT, direction: DESC }) {
      totalCount
      nodes { name description url stargazerCount forkCount pushedAt primaryLanguage { name } }
    }
    contributionsCollection { contributionCalendar { totalContributions } }
  }
}`;

// "https://github.com/octocat/" -> "octocat" (profile links only, not repos or orgs pages).
export function githubLogin(url) {
  const m = String(url || "").match(/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/?(?:[?#].*)?$/i);
  if (!m) return null;
  const login = m[1];
  return /^(orgs|about|features|topics|explore|sponsors|marketplace|settings|login|join)$/i.test(login) ? null : login;
}

export function activityLevel(contributions) {
  if (contributions == null) return null;
  if (contributions >= 400) return "Very active";
  if (contributions >= 100) return "Active";
  if (contributions >= 15) return "Occasional";
  return "Quiet";
}

// Turn the GraphQL user into the small summary the app shows.
export function summarize(u) {
  if (!u) return { found: false };
  const repos = u.repositories?.nodes || [];
  const langs = new Map();
  for (const r of repos) if (r.primaryLanguage?.name) langs.set(r.primaryLanguage.name, (langs.get(r.primaryLanguage.name) || 0) + 1);
  const contributions = u.contributionsCollection?.contributionCalendar?.totalContributions ?? null;
  const top = [...repos].sort((a, b) => b.stargazerCount - a.stargazerCount || String(b.pushedAt).localeCompare(String(a.pushedAt))).slice(0, 3);
  return {
    found: true,
    login: u.login,
    url: u.url,
    contributions, // public contributions in the last 12 months
    level: activityLevel(contributions),
    repos: u.repositories?.totalCount ?? repos.length,
    stars: repos.reduce((n, r) => n + (r.stargazerCount || 0), 0),
    followers: u.followers?.totalCount ?? 0,
    languages: [...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => n),
    lastPush: repos[0]?.pushedAt || null,
    since: u.createdAt ? u.createdAt.slice(0, 4) : null,
    top: top.map((r) => ({ name: r.name, url: r.url, description: (r.description || "").slice(0, 140), stars: r.stargazerCount, language: r.primaryLanguage?.name || null, pushedAt: r.pushedAt })),
  };
}

async function fetchUser(login, token) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "Prospectly" },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`github ${res.status}`);
  const d = await res.json();
  if (d.errors?.some((e) => e.type === "NOT_FOUND")) return null;
  if (d.errors?.length && !d.data?.user) throw new Error(`github: ${d.errors[0].message}`);
  return d.data?.user || null;
}

// Summary for a GitHub profile URL, from the shared cache when fresh. Returns null when there's
// no usable link or no token; never throws.
export async function githubActivity(url, cache = null, token = process.env.GITHUB_TOKEN) {
  const login = githubLogin(url);
  if (!login || !token) return null;
  const key = `gh/u/${login.toLowerCase()}`;
  const hit = cache ? await cache.get(key, { type: "json" }).catch(() => null) : null;
  if (hit && Date.now() - (hit.fetchedAt || 0) < CACHE_DAYS * 864e5) return hit;
  try {
    const out = { ...summarize(await fetchUser(login, token)), fetchedAt: Date.now() };
    if (cache) await cache.setJSON(key, out).catch(() => {});
    return out;
  } catch (err) {
    console.error("github activity", login, err.message);
    return hit || null;
  }
}
