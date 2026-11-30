import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAdmin } from "../../lib/auth.js";
import { grantCredits } from "../../lib/accounts.js";
import { accountOverview } from "../../lib/admin-overview.js";

// GET -> every account: who they are, sign-in, balance and purchases.  POST { email, amount, note } -> add credits.
export default withAdmin(async (req: Request) => {
  const store = appStore("accounts");
  try {
    if (req.method === "POST") return Response.json(await grantCredits(store, (await req.json().catch(() => ({}))) || {}));
    const { rows, generatedAt } = await accountOverview(store);
    return Response.json({ accounts: rows, generatedAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return Response.json({ error: err?.message || "Failed." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/admin/accounts", method: ["GET", "POST"] };
