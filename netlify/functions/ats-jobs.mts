import type { Config } from "@netlify/functions";
import { withAuth } from "../../lib/auth.js";
import { handleAtsJobs, importAtsJob } from "../../lib/ats.js";
import { importJob } from "../../lib/importer.js";

// GET ?board=<careers link or name>  or  ?ats=&company=  (&q=) -> open jobs from the public job board.
// POST { ats, company, id } -> search-form fields for that job.
export default withAuth(async (req: Request) => {
  try {
    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      return Response.json(await importAtsJob(body || {}, importJob));
    }
    const p = Object.fromEntries(new URL(req.url).searchParams);
    return Response.json(await handleAtsJobs(p));
  } catch (err: any) {
    console.error(err);
    return Response.json(
      { error: err?.userFacing ? err.message : "Couldn't load jobs from that careers site. Try again, or import a single job from the Job link tab." },
      { status: err?.userFacing ? 400 : 502 },
    );
  }
});

export const config: Config = { path: "/api/ats/jobs", method: ["GET", "POST"] };
