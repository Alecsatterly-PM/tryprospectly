import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { revealContact, draftMessage, draftSubject, contactPrices } from "../../lib/outreach.js";
import { getStyle, publicStyle, saveStyle, addSample } from "../../lib/style.js";
import { joinWaitlist } from "../../lib/waitlist.js";

// POST { action: "contact", candidateId, want: ["email","phone"] } -> unlock (charged per item found)
// POST { action: "prices" }                         -> credits per personal email / phone
// POST { action: "draft", candidateId, projectId?, channel, recruiter } -> message draft (free)
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const body = (await req.json().catch(() => ({}))) || {};
  const accounts = appStore("accounts");
  try {
    if (body.action === "contact") {
      return Response.json(await revealContact({ accounts, cache: appStore("contact-cache"), profiles: appStore("pdl-profiles"), user, candidateId: body.candidateId, want: body.want }));
    }
    // Writing style memory: a message they wrote themselves, the style page, and edits to it.
    if (body.action === "sample") return Response.json(await addSample(accounts, user, body));
    if (body.action === "style") return Response.json(publicStyle(await getStyle(accounts, user)));
    if (body.action === "style-save") return Response.json(await saveStyle(accounts, user, body));
    // "Notify me" for sending from Gmail inside Prospectly (coming soon).
    if (body.action === "notify") return Response.json(await joinWaitlist(accounts, user, String(body.sender || "")));
    if (body.action === "prices") {
      return Response.json({ prices: contactPrices() });
    }
    if (body.action === "subject") return Response.json(await draftSubject({ accounts, user, candidateId: body.candidateId, projectId: body.projectId, body: body.body }));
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
