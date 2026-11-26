import type { Config } from "@netlify/functions";
import { withAuth } from "../../lib/auth.js";
import { getStore } from "@netlify/blobs";
import { validateRequest, executeRun } from "../../lib/runs.js";
import { createProfileCache } from "../../lib/profile-cache.js";
import { createCompanyDirectory } from "../../lib/companies.js";

// Background function: Netlify replies 202 immediately and lets this run for up to
// 15 minutes. Progress and the final shortlist are written to Netlify Blobs.
export default withAuth(async (req: Request, _ctx: unknown, user: { id: string; email: string | null } | null) => {
  const parsed = validateRequest(await req.json().catch(() => null));
  if ("error" in parsed) {
    console.error(parsed.error);
    return;
  }
  // Profiles bought from PDL are kept in "pdl-profiles" and reused by later searches.
  const profiles = createProfileCache(getStore({ name: "pdl-profiles", consistency: "strong" }), getStore("enrichment-needed"));
  await executeRun(getStore("sourcing-runs"), { ...parsed, user }, profiles, getStore("suggest-cache"), getStore({ name: "accounts", consistency: "strong" }), createCompanyDirectory(getStore("company-directory")));
});

export const config: Config = { background: true, path: "/api/source/start", method: "POST" };
