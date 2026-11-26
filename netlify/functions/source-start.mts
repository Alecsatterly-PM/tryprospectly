import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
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
  const profiles = createProfileCache(appStore("pdl-profiles"), appStore("enrichment-needed"));
  await executeRun(appStore("sourcing-runs"), { ...parsed, user }, profiles, appStore("suggest-cache"), appStore("accounts"), createCompanyDirectory(appStore("company-directory")));
});

export const config: Config = { background: true, path: "/api/source/start", method: "POST" };
