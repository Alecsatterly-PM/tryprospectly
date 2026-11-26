import { publicAuthConfig } from "./auth.js";
import { runSourcing } from "./agent.js";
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

export async function executeRun(store, { id, job, options, user = null }, profileCache = null, insightsStore = null) {
  const run = { status: "running", job, options, user, events: [], startedAt: Date.now(), updatedAt: Date.now() };
  let writing = Promise.resolve();
  const persist = () => {
    run.updatedAt = Date.now();
    const snapshot = JSON.parse(JSON.stringify(run));
    writing = writing.then(() => store.setJSON(id, snapshot)).catch((e) => console.error("persist failed", e));
    return writing;
  };

  await persist();
  try {
    await runSourcing(
      job,
      options,
      (evt) => {
        run.events.push(evt);
        if (evt.type === "result") run.status = "done";
        persist();
      },
      { profileCache, runId: id, insightsStore },
    );
    if (run.status !== "done") run.status = "done";
  } catch (err) {
    console.error(err);
    run.status = "error";
    run.events.push({ type: "error", message: err?.message || String(err) });
  }
  await persist();
}

// Runs started by a signed-in user are only visible to that user.
export function canSee(run, user) {
  return !run.user || (user && run.user.id === user.id);
}

export function configInfo(env) {
  return {
    auth: publicAuthConfig(env),
    demo: env("DEMO_MODE") === "true",
    hasPdlKey: !!env("PDL_API_KEY"),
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

// Optional extra lock on admin pages: if ADMIN_PASSCODE is set, the request must send it.
export function adminAllowed(env, passcode) {
  const expected = env("ADMIN_PASSCODE");
  return !expected || passcode === expected;
}
