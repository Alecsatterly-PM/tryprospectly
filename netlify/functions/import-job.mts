import type { Config } from "@netlify/functions";
import { withAuth } from "../../lib/auth.js";
import { importJob } from "../../lib/importer.js";

// POST { url } or { text } -> search-form fields extracted from a job posting.
export default withAuth(async (req: Request) => {
  const body = await req.json().catch(() => ({}));
  try {
    return Response.json(await importJob({ url: body?.url, text: body?.text }));
  } catch (err: any) {
    console.error(err);
    return Response.json(
      { error: err?.userFacing ? err.message : "Couldn't import that job. Try pasting the job text instead." },
      { status: err?.userFacing ? 400 : 500 },
    );
  }
});

export const config: Config = { path: "/api/import-job", method: "POST" };
