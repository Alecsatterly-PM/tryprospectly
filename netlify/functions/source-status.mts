import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { RUN_ID, canSee, publicRun } from "../../lib/runs.js";

export default withAuth(async (req: Request, _ctx: unknown, user: { id: string } | null) => {
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!RUN_ID.test(id)) return Response.json({ error: "Invalid run id." }, { status: 400 });
  const run = await appStore("sourcing-runs").get(id, { type: "json", consistency: "strong" });
  // A search is only visible to the person who ran it.
  if (!run || !canSee(run, user)) return Response.json({ status: "pending" }, { status: 404 });
  return Response.json(publicRun(run), { headers: { "Cache-Control": "no-store" } });
});

export const config: Config = { path: "/api/source/status", method: "GET" };
