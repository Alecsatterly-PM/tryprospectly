import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { withAuth } from "../../lib/auth.js";
import { createCheckout } from "../../lib/billing.js";

// POST { pack } -> { url } of a Stripe-hosted Checkout page for that credit pack.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  try {
    const { pack, autoTopup } = (await req.json().catch(() => ({}))) || {};
    const origin = process.env.PUBLIC_URL || new URL(req.url).origin;
    const store = getStore({ name: "accounts", consistency: "strong" });
    return Response.json(await createCheckout({ store, user, packKey: pack, origin, autoTopup }));
  } catch (err: any) {
    console.error(err);
    return Response.json({ error: err?.userFacing ? err.message : "Couldn't start checkout. Please try again." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/billing/checkout", method: "POST" };
