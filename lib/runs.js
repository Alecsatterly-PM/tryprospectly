import { publicAuthConfig } from "./auth.js";
import { getAccount, ownedIds, balanceOf, recordSearch } from "./accounts.js";
import { maybeAutoTopup } from "./billing.js";
import { logActivity } from "./activity.js";
import { runSourcing } from "./agent.js";
import { hiringCompanyOf, domainFromPosting } from "./companies.js";
import { buildCalibration } from "./calibration.js";

// The hiring company's website (for its logo), from the company directory.
async function jobLogo(job, companies) {
  if (job.company_domain) return;
  const name = hiringCompanyOf(job);
  if (!name) return;
  // A posting on the company's own site (e.g. stripe.com/jobs/...) names the website directly.
  const own = domainFromPosting(job.sourceUrl);
  if (own) { job.company_domain = own; return; }
  if (!companies) return;
  const m = await companies.lookup([name]).catch(() => new Map());
  job.company_domain = [...m.values()][0] || null;
}
import { CRITERIA, DEFAULT_WEIGHTS, MUST_HAVE_PENALTY } from "./scoring.js";

// A sourcing run can take minutes, longer than a normal serverless request is allowed
// to live. So the UI starts a run, and then polls for its progress. The store is
// in-memory locally and Netlify Blobs when deployed; both expose get/setJSON.

export const RUN_ID = /^[a-z0-9-]{8,64}$/i;

export function validateRequest(body) {
  const { id, job = {}, options = {} } = body || {};
  if (!RUN_ID.test(id || "")) return { error: "Invalid run id." };
  if (!job.title?.trim() || !job.description?.trim()) return { error: "Job title and description are required." };
  return { id, job, options };
}

export async function executeRun(store, { id, job, options, user = null }, profileCache = null, insightsStore = null, accountsStore = null, companies = null) {
  const run = { status: "running", job, options, user, events: [], startedAt: Date.now(), updatedAt: Date.now() };
  let writing = Promise.resolve();
  const persist = () => {
    run.updatedAt = Date.now();
    const snapshot = JSON.parse(JSON.stringify(run));
    writing = writing.then(() => store.setJSON(id, snapshot)).catch((e) => console.error("persist failed", e));
    return writing;
  };

  await persist();
  // The recruiter's account: candidates they already have (free) and credits left.
  // Searching again for a job the team has given feedback on: calibrate scoring with it.
  const calibration = accountsStore && options?.projectId ? await buildCalibration(accountsStore, user, options.projectId).catch(() => null) : null;
  if (calibration?.text) {
    run.events.push({ type: "status", step: "plan", message: `Using your team's feedback on ${calibration.yes + calibration.no} earlier candidate${calibration.yes + calibration.no === 1 ? "" : "s"} to score this search.` });
  }
  let owned = new Set();
  let creditLimit = Infinity;
  if (accountsStore) {
    const acct = await getAccount(accountsStore, user);
    owned = await ownedIds(accountsStore, user);
    creditLimit = balanceOf(acct);
  }
  let recording = Promise.resolve();
  try {
    await runSourcing(
      job,
      options,
      (evt) => {
        if (evt.type === "result" && accountsStore) {
          // Save the shortlist to their account and charge before showing results.
          recording = jobLogo(job, companies)
            .then(() => recordSearch(accountsStore, user, { runId: id, projectId: options?.projectId, job, result: evt }))
            .then(async (account) => {
              evt.account = account;
              const added = account?.addedIds?.length || 0;
              await logActivity(accountsStore, user, { type: "search", projectId: account?.projectId || options?.projectId || id, title: job.title, runId: id, found: (evt.shortlist || []).length, added, charged: account?.charged || 0, auto: !!options?.auto, quiet: !options?.auto }).catch((e) => console.error("activity", e));
            })
            .catch((e) => console.error("recording search failed", e))
            .then(() => { run.events.push(evt); run.status = "done"; return persist(); });
          return;
        }
        run.events.push(evt);
        if (evt.type === "result") run.status = "done";
        persist();
      },
      { profileCache, runId: id, insightsStore, owned, creditLimit, companies, calibration },
    );
    await recording;
    // Running low? Auto top-up (if they turned it on) charges their saved card now.
    if (accountsStore && user?.id) await maybeAutoTopup(accountsStore, user.id).catch((e) => console.error("auto top-up", e));
    if (run.status !== "done") run.status = "done";
  } catch (err) {
    console.error(err);
    run.status = "error";
    run.events.push({ type: "error", message: err?.message || String(err) });
  }
  await persist();
  const result = run.events.find((e) => e.type === "result");
  return { status: run.status, account: result?.account || null, error: run.status === "error" ? run.events.at(-1)?.message : null };
}

// What a recruiter sees of a run. Internal sourcing details (the shared library, what
// Prospectly paid for, its data-provider balance and queries) stay on the server.
export function publicRun(run) {
  const events = [];
  for (const e of run.events || []) {
    if (e.type === "cache") continue;
    if (e.type === "search") { events.push({ type: "search", label: e.label, returned: e.returned }); continue; }
    if (e.type === "result") {
      const { fromSaved, bought, creditsSpent, creditsRemaining, ...stats } = e.stats || {};
      const insights = e.insights ? { ...e.insights, sample: undefined } : e.insights;
      events.push({
        type: "result", plan: e.plan, insights, stats, weights: e.weights, remote: e.remote, demo: e.demo, account: e.account,
        shortlist: (e.shortlist || []).map(({ saved, ...s }) => s),
      });
      continue;
    }
    events.push(e);
  }
  return { status: run.status, startedAt: run.startedAt, updatedAt: run.updatedAt, job: run.job, events };
}

// Runs started by a signed-in user are only visible to that user.
export function canSee(run, user) {
  return !run.user || (user && run.user.id === user.id);
}

export function configInfo(env) {
  return {
    auth: publicAuthConfig(env),
    billing: !!env("STRIPE_SECRET_KEY"),
    demo: env("DEMO_MODE") === "true",
    hasPdlKey: !!env("PDL_API_KEY"),
    logos: { brandfetch: env("BRANDFETCH_CLIENT_ID") || null }, // public client ID, meant for the browser
    hasAnthropicKey: !!(env("ANTHROPIC_API_KEY") || env("ANTHROPIC_AUTH_TOKEN")),
    scoring: { criteria: CRITERIA, defaults: DEFAULT_WEIGHTS, mustHavePenalty: MUST_HAVE_PENALTY },
  };
}

// ---- Admin search log -------------------------------------------------------

// One row per search, newest first. Reads every run record; fine for hundreds of runs.
export async function listRuns(store, limit = 200) {
  const { blobs } = await store.list();
  const rows = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(16, blobs.length) }, async () => {
      while (i < blobs.length) {
        const { key } = blobs[i++];
        const run = await store.get(key, { type: "json" }).catch(() => null);
        if (run) rows.push(summarizeRun(key, run));
      }
    }),
  );
  return rows.sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
}

export function summarizeRun(id, run) {
  const ev = run.events || [];
  const result = ev.find((e) => e.type === "result");
  const plan = ev.find((e) => e.type === "plan")?.plan || result?.plan;
  const error = ev.find((e) => e.type === "error")?.message;
  const st = result?.stats || {};
  const top = (result?.shortlist || [])[0];
  // A run whose worker died never writes "done"; call it stalled after 15 minutes.
  const status = run.status === "running" && Date.now() - run.updatedAt > 15 * 60_000 ? "stalled" : run.status;
  return {
    id,
    status,
    error: error || null,
    startedAt: run.startedAt,
    durationMs: st.ms ?? (run.updatedAt - run.startedAt),
    title: run.job?.title || plan?.role_summary || "(untitled)",
    location: run.job?.location || null,
    userEmail: run.user?.email || null,
    remote: !!run.job?.remote,
    matchCount: st.matchCount?.total ?? null,
    screened: st.screened ?? null,
    fromSaved: st.fromSaved ?? null,
    bought: st.bought ?? null,
    creditsSpent: st.creditsSpent ?? null,
    creditsRemaining: st.creditsRemaining ?? null,
    counts: st.counts || null,
    top: top ? { name: top.profile.name, score: top.evaluation.fit_score, verdict: top.evaluation.verdict } : null,
    demo: !!result?.demo,
  };
}

