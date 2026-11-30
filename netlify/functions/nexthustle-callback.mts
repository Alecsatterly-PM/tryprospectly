import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { finishConnect } from "../../lib/nexthustle.js";

// Next Hustle sends the browser back here after the recruiter allows (or cancels) the
// connection. The one-time state ties it to the Prospectly account that started it.
export default async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const to = await finishConnect(appStore("accounts"), { code: q.get("code"), state: q.get("state"), error: q.get("error") }).catch((e) => { console.error("nexthustle callback", e); return "/app?new=1&nh=error"; });
  return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store" } });
};

export const config: Config = { path: "/api/nexthustle/callback", method: "GET" };
