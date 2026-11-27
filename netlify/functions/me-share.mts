import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { createShare, shareStatus, revokeShare } from "../../lib/share.js";

// POST { projectId, action: "status" | "create" | "revoke" } -> the job's feedback link
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const body = (await req.json().catch(() => ({}))) || {};
  const store = appStore("accounts");
  const origin = process.env.PUBLIC_URL || new URL(req.url).origin;
  const id = String(body.projectId || "");
  if (!/^[\w-]{8,64}$/.test(id)) return Response.json({ error: "Invalid job." }, { status: 400 });
  try {
    if (body.action === "create") return Response.json(await createShare(store, user, id, origin, typeof body.name === "string" ? body.name : null));
    if (body.action === "revoke") return Response.json(await revokeShare(store, user, id));
    return Response.json(await shareStatus(store, user, id, origin));
  } catch (err: any) {
    return Response.json({ error: err?.userFacing ? err.message : "Something went wrong." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/me/share", method: "POST" };
