import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { withAuth } from "../../lib/auth.js";
import { revealContact, draftMessage, contactPrices } from "../../lib/outreach.js";

// POST { action: "contact", candidateId, want: ["email","phone"] } -> unlock (charged per item found)
// POST { action: "prices" }                         -> credits per personal email / phone
// POST { action: "draft", candidateId, projectId?, channel, recruiter } -> message draft (free)
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const body = (await req.json().catch(() => ({}))) || {};
  const accounts = getStore({ name: "accounts", consistency: "strong" });
  try {
    if (body.action === "contact") {
      return Response.json(await revealContact({ accounts, cache: getStore({ name: "contact-cache", consistency: "strong" }), profiles: getStore({ name: "pdl-profiles", consistency: "strong" }), user, candidateId: body.candidateId, want: body.want }));
    }
    if (body.action === "prices") {
      return Response.json({ prices: contactPrices() });
    }
    if (body.action === "draft") {
      return Response.json(await draftMessage({ accounts, user, candidateId: body.candidateId, projectId: body.projectId, channel: body.channel === "linkedin" ? "linkedin" : "email", recruiter: body.recruiter || {} }));
    }
    return Response.json({ error: "Unknown action." }, { status: 400 });
  } catch (err: any) {
    console.error(err);
    return Response.json({ error: err?.userFacing ? err.message : "Something went wrong. Please try again." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/me/outreach", method: "POST" };
