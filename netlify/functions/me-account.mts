import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { withAuth } from "../../lib/auth.js";
import { getAccount, publicAccount } from "../../lib/accounts.js";

// GET -> this user's credit balance and recent credit history.
export default withAuth(async (_req: Request, _ctx: unknown, user: any) => {
  const acct = await getAccount(getStore({ name: "accounts", consistency: "strong" }), user);
  return Response.json(publicAccount(acct), { headers: { "Cache-Control": "no-store" } });
});

export const config: Config = { path: "/api/me/account", method: "GET" };
