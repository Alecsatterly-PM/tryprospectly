import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { listProjects, getProjectWithFeedback, setShortlisted, addToProject } from "../../lib/accounts.js";
import { createCompanyDirectory } from "../../lib/companies.js";

// GET -> this user's projects.  GET ?id=<project> -> one project with its candidates.
// POST { projectId, candidateId, stage?, add?, note? } -> move them to a stage / save a note.
// POST { action: "add", projectId, candidateId } -> add someone already unlocked to this job.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const store = appStore("accounts");
  if (req.method === "POST") {
    try {
      const body = (await req.json().catch(() => ({}))) || {};
      // { action: "add" } adds someone already unlocked to this job; otherwise a stage or note change.
      return Response.json(body.action === "add" ? await addToProject(store, user, body) : await setShortlisted(store, user, body));
    } catch (err: any) {
      return Response.json({ error: err?.message || "Couldn't update the project." }, { status: err?.status || 500 });
    }
  }
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (!/^[\w-]{8,64}$/.test(id)) return Response.json({ error: "Invalid project." }, { status: 400 });
    const p = await getProjectWithFeedback(store, user, id);
    return p ? Response.json(p, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Not found." }, { status: 404 });
  }
  return Response.json({ projects: await listProjects(store, user, createCompanyDirectory(appStore("company-directory"))) }, { headers: { "Cache-Control": "no-store" } });
});

export const config: Config = { path: "/api/me/projects", method: ["GET", "POST"] };
