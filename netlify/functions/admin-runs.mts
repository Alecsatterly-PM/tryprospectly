import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { listRuns, adminAllowed, RUN_ID } from "../../lib/runs.js";
import { createProfileCache } from "../../lib/profile-cache.js";

// GET /api/admin/runs           -> search log (one row per search) + totals
// GET /api/admin/runs?id=<run>  -> full record of one search (brief, plan, queries, everyone returned)
export default async (req: Request) => {
  if (!adminAllowed((k) => Netlify.env.get(k), req.headers.get("x-admin-passcode") ?? undefined)) {
    return Response.json({ error: "Admin passcode required." }, { status: 401 });
  }
  const runs = getStore("sourcing-runs");
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (!RUN_ID.test(id)) return Response.json({ error: "Invalid run id." }, { status: 400 });
    const run = await runs.get(id, { type: "json", consistency: "strong" });
    if (!run) return Response.json({ error: "Not found." }, { status: 404 });
    return Response.json(run, { headers: { "Cache-Control": "no-store" } });
  }
  const [rows, savedProfiles] = await Promise.all([
    listRuns(runs),
    createProfileCache(getStore("pdl-profiles")).size().catch(() => null),
  ]);
  return Response.json({ runs: rows, savedProfiles }, { headers: { "Cache-Control": "no-store" } });
};

export const config: Config = { path: "/api/admin/runs", method: "GET" };
