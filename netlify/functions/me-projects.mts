import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { withAuth } from "../../lib/auth.js";
import { listProjects, getProject } from "../../lib/accounts.js";

// GET -> this user's sourcing projects.  GET ?id=<run> -> one project with its candidates.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const store = getStore({ name: "accounts", consistency: "strong" });
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (!/^[\w-]{8,64}$/.test(id)) return Response.json({ error: "Invalid project." }, { status: 400 });
    const p = await getProject(store, user, id);
    return p ? Response.json(p, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Not found." }, { status: 404 });
  }
  return Response.json({ projects: await listProjects(store, user) }, { headers: { "Cache-Control": "no-store" } });
});

export const config: Config = { path: "/api/me/projects", method: "GET" };
