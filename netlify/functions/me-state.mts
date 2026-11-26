import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { withAuth } from "../../lib/auth.js";
import { getUserState, patchUserState } from "../../lib/user-state.js";

// GET -> this user's saved workspace. PATCH { key: value | null } -> merge and save.
export default withAuth(async (req: Request, _ctx: unknown, user: { id: string } | null) => {
  const store = getStore({ name: "user-state", consistency: "strong" });
  try {
    if (req.method === "PATCH") {
      const patch = await req.json().catch(() => null);
      return Response.json(await patchUserState(store, user, patch), { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json(await getUserState(store, user), { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    console.error(err);
    return Response.json({ error: err?.message || "Couldn't save." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/me/state", method: ["GET", "PATCH"] };
