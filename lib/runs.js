import { runSourcing } from "./agent.js";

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

export async function executeRun(store, { id, job, options }, profileCache = null) {
  const run = { status: "running", events: [], startedAt: Date.now(), updatedAt: Date.now() };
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
      { profileCache, runId: id },
    );
    if (run.status !== "done") run.status = "done";
  } catch (err) {
    console.error(err);
    run.status = "error";
    run.events.push({ type: "error", message: err?.message || String(err) });
  }
  await persist();
}

export function configInfo(env) {
  return {
    demo: env("DEMO_MODE") === "true",
    hasPdlKey: !!env("PDL_API_KEY"),
    hasAnthropicKey: !!(env("ANTHROPIC_API_KEY") || env("ANTHROPIC_AUTH_TOKEN")),
  };
}
