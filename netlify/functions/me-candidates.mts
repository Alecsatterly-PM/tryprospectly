import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { listCandidates, getCandidate } from "../../lib/accounts.js";
import { createCompanyDirectory } from "../../lib/companies.js";

// GET -> every candidate this user has unlocked.  GET ?id=<profile> -> one candidate in full.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const store = appStore("accounts");
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (id.length > 200) return Response.json({ error: "Invalid candidate." }, { status: 400 });
    const c = await getCandidate(store, user, id, appStore("pdl-profiles"), createCompanyDirectory(appStore("company-directory")), appStore("suggest-cache"));
    return c ? Response.json(c, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Not found." }, { status: 404 });
  }
  return Response.json({ candidates: await listCandidates(store, user, createCompanyDirectory(appStore("company-directory"))) }, { headers: { "Cache-Control": "no-store" } });
});

export const config: Config = { path: "/api/me/candidates", method: "GET" };
