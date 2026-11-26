import type { Config } from "@netlify/functions";
import { withAuth } from "../../lib/auth.js";
import { getStore } from "@netlify/blobs";
import { checkTitle } from "../../lib/suggest.js";

// POST { title, description, experience } -> is this a title candidates use? If not, standard alternatives.
export default withAuth(async (req: Request) => {
  const body = await req.json().catch(() => ({}));
  try {
    return Response.json(await checkTitle(body, getStore("suggest-cache")));
  } catch (err) {
    console.error(err);
    return Response.json({ status: "unknown" });
  }
});

export const config: Config = { path: "/api/title-check", method: "POST" };
