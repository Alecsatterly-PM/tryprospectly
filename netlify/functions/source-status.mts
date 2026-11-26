import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { RUN_ID } from "../../lib/runs.js";

export default async (req: Request) => {
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!RUN_ID.test(id)) return Response.json({ error: "Invalid run id." }, { status: 400 });
  const run = await getStore("sourcing-runs").get(id, { type: "json", consistency: "strong" });
  if (!run) return Response.json({ status: "pending" }, { status: 404 });
  return Response.json(run, { headers: { "Cache-Control": "no-store" } });
};

export const config: Config = { path: "/api/source/status", method: "GET" };
