import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { redeemToken, runAlert } from "../../lib/alerts.js";
import { executeRun } from "../../lib/runs.js";
import { sendEmail } from "../../lib/notify.js";
import { createProfileCache } from "../../lib/profile-cache.js";
import { createCompanyDirectory } from "../../lib/companies.js";

// Background: one weekly alert's search. Started by alerts-due with a one-time token, so
// nobody else can trigger a run (or spend someone's credits) by calling this URL.
export default async (req: Request) => {
  const store = appStore("accounts");
  const { token } = (await req.json().catch(() => ({}))) || {};
  const t = await redeemToken(store, token);
  if (!t) { console.error("alert run: bad or used token"); return; }
  const profiles = createProfileCache(appStore("pdl-profiles"), appStore("enrichment-needed"));
  const out = await runAlert(store, t, {
    execute: (r: any) => executeRun(appStore("sourcing-runs"), r, profiles, appStore("suggest-cache"), store, createCompanyDirectory(appStore("company-directory"))),
    send: sendEmail,
    origin: process.env.PUBLIC_URL || "https://tryprospectly.com",
  });
  console.log("alert run", t.projectId, JSON.stringify(out));
};

export const config: Config = { background: true, path: "/api/internal/alert-run", method: "POST" };
