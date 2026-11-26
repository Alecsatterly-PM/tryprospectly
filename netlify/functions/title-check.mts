import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { checkTitle } from "../../lib/suggest.js";

// POST { title, description, experience } -> is this a title candidates use? If not, standard alternatives.
export default withAuth(async (req: Request) => {
  const body = await req.json().catch(() => ({}));
  try {
    return Response.json(await checkTitle(body, appStore("suggest-cache")));
  } catch (err) {
    console.error(err);
    return Response.json({ status: "unknown" });
  }
});

export const config: Config = { path: "/api/title-check", method: "POST" };
