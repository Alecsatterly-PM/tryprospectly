import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { reviewView, addFeedback } from "../../lib/share.js";
import { createCompanyDirectory } from "../../lib/companies.js";

// Public (no sign-in): the shared feedback page for a job.
// GET ?token= -> candidates to review.  POST { token, candidateId, vote, comment, name, rid } -> save.
export default async (req: Request) => {
  const store = appStore("accounts");
  try {
    if (req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) || {};
      return Response.json(await addFeedback(store, b.token, b));
    }
    const token = new URL(req.url).searchParams.get("token") || "";
    return Response.json(await reviewView(store, token, createCompanyDirectory(appStore("company-directory"))), { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  } catch (err: any) {
    return Response.json({ error: err?.userFacing ? err.message : "Something went wrong." }, { status: err?.status || 500 });
  }
};

export const config: Config = { path: "/api/review", method: ["GET", "POST"] };
