import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { claimDueAlerts } from "../../lib/alerts.js";

// Every hour: find weekly alerts that are due and start each one as a background run
// (scheduled functions have a short time limit; a search takes a minute or two).
export default async () => {
  const claimed = await claimDueAlerts(appStore("accounts"));
  const origin = process.env.URL || "https://tryprospectly.com";
  for (const c of claimed) {
    await fetch(`${origin}/api/internal/alert-run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: c.token }) })
      .catch((e) => console.error("alert start failed", c.projectId, e));
  }
  if (claimed.length) console.log("alerts started", claimed.length);
};

export const config: Config = { schedule: "23 * * * *" };
