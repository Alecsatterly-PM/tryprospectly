import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { listRuns, RUN_ID } from "../../lib/runs.js";
import { withAdmin } from "../../lib/auth.js";
import { createProfileCache } from "../../lib/profile-cache.js";

// GET /api/admin/runs           -> search log (one row per search) + totals
// GET /api/admin/runs?id=<run>  -> full record of one search (brief, plan, queries, everyone returned)
export default withAdmin(async (req: Request) => {
  const runs = appStore("sourcing-runs");
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (!RUN_ID.test(id)) return Response.json({ error: "Invalid run id." }, { status: 400 });
    const run = await runs.get(id, { type: "json", consistency: "strong" });
    if (!run) return Response.json({ error: "Not found." }, { status: 404 });
    return Response.json(run, { headers: { "Cache-Control": "no-store" } });
  }
  const [rows, savedProfiles] = await Promise.all([
    listRuns(runs),
    createProfileCache(appStore("pdl-profiles")).size().catch(() => null),
  ]);
  return Response.json({ runs: rows, savedProfiles }, { headers: { "Cache-Control": "no-store" } });
});

export const config: Config = { path: "/api/admin/runs", method: "GET" };
