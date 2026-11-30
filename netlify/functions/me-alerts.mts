import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { getAlert, listAlerts, setAlert } from "../../lib/alerts.js";

// GET ?project=<id> -> that job's weekly alert.  GET -> every job with alerts on.
// POST { projectId, enabled?, maxNew? } -> turn a job's alert on/off or change its weekly cap.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const store = appStore("accounts");
  const h = { "Cache-Control": "no-store" };
  try {
    if (req.method === "POST") return Response.json(await setAlert(store, user, (await req.json().catch(() => ({}))) || {}), { headers: h });
    const pid = new URL(req.url).searchParams.get("project");
    return Response.json(pid ? await getAlert(store, user, pid) : { alerts: await listAlerts(store, user) }, { headers: h });
  } catch (err: any) {
    return Response.json({ error: err?.message || "Couldn't update the alert." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/me/alerts", method: ["GET", "POST"] };
