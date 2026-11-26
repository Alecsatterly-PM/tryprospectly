import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { adminAllowed } from "../../lib/runs.js";
import { listAccounts, grantCredits } from "../../lib/accounts.js";

// GET -> all accounts with balances.  POST { email, amount, note } -> add credits.
export default async (req: Request) => {
  if (!adminAllowed((k) => Netlify.env.get(k), req.headers.get("x-admin-passcode") ?? undefined)) {
    return Response.json({ error: "Admin passcode required." }, { status: 401 });
  }
  const store = getStore({ name: "accounts", consistency: "strong" });
  try {
    if (req.method === "POST") return Response.json(await grantCredits(store, (await req.json().catch(() => ({}))) || {}));
    return Response.json({ accounts: await listAccounts(store) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return Response.json({ error: err?.message || "Failed." }, { status: err?.status || 500 });
  }
};

export const config: Config = { path: "/api/admin/accounts", method: ["GET", "POST"] };
