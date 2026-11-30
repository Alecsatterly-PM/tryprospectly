import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { listActivity, unreadCount, markActivitySeen } from "../../lib/activity.js";

// GET -> { items, unread }.  GET ?count=1 -> { unread } (the nav badge).
// POST { action: "seen" } -> everything so far is read.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const store = appStore("accounts");
  const h = { "Cache-Control": "no-store" };
  if (req.method === "POST") return Response.json(await markActivitySeen(store, user), { headers: h });
  if (new URL(req.url).searchParams.get("count")) return Response.json({ unread: await unreadCount(store, user) }, { headers: h });
  return Response.json(await listActivity(store, user), { headers: h });
});

export const config: Config = { path: "/api/me/activity", method: ["GET", "POST"] };
