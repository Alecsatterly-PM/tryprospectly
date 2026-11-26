import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { withAuth } from "../../lib/auth.js";
import { setAutoTopup } from "../../lib/billing.js";

// POST { enabled, pack?, threshold? } -> change or turn off auto top-up.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  try {
    const body = (await req.json().catch(() => ({}))) || {};
    return Response.json(await setAutoTopup(getStore({ name: "accounts", consistency: "strong" }), user, body));
  } catch (err: any) {
    return Response.json({ error: err?.userFacing ? err.message : "Couldn't update auto top-up." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/billing/auto-topup", method: "POST" };
