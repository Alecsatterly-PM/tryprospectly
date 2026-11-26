import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { validateRequest, executeRun } from "../../lib/runs.js";

// Background function: Netlify replies 202 immediately and lets this run for up to
// 15 minutes. Progress and the final shortlist are written to Netlify Blobs.
export default async (req: Request) => {
  const parsed = validateRequest(await req.json().catch(() => null));
  if ("error" in parsed) {
    console.error(parsed.error);
    return;
  }
  await executeRun(getStore("sourcing-runs"), parsed);
};

export const config: Config = { background: true, path: "/api/source/start", method: "POST" };
