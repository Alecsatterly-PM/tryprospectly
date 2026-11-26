import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAdmin } from "../../lib/auth.js";
import { listAccounts, grantCredits } from "../../lib/accounts.js";

// GET -> all accounts with balances.  POST { email, amount, note } -> add credits.
export default withAdmin(async (req: Request) => {
  const store = appStore("accounts");
  try {
    if (req.method === "POST") return Response.json(await grantCredits(store, (await req.json().catch(() => ({}))) || {}));
    return Response.json({ accounts: await listAccounts(store) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return Response.json({ error: err?.message || "Failed." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/admin/accounts", method: ["GET", "POST"] };
