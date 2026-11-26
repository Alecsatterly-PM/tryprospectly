import type { Config } from "@netlify/functions";
import { withAuth } from "../../lib/auth.js";
import { getStore } from "@netlify/blobs";
import { suggest } from "../../lib/suggest.js";

// GET /api/suggest?field=title|skill|location&q=prod -> typeahead suggestions (cached).
export default withAuth(async (req: Request) => {
  const u = new URL(req.url);
  const out = await suggest(u.searchParams.get("field") || "", u.searchParams.get("q") || "", getStore("suggest-cache"));
  return Response.json(out, { headers: { "Cache-Control": "private, max-age=3600" } });
});

export const config: Config = { path: "/api/suggest", method: "GET" };
