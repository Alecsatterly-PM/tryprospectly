import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { supabaseStore } from "../../lib/store.js";

// TEMPORARY: one-time copy of every Netlify Blobs store into Supabase (public.kv).
// Never overwrites a record that already exists in Supabase. Only callable with the Supabase
// server key (x-migrate-token header), which already grants full database access anyway.
// Progress/result is written to kv store "migration", key "status". Remove once verified.
const STORES = ["accounts", "user-state", "pdl-profiles", "enrichment-needed", "contact-cache", "company-directory", "suggest-cache", "sourcing-runs"];

async function mapLimit<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

export default async (req: Request) => {
  const token = Netlify.env.get("SUPABASE_SECRET_KEY") || Netlify.env.get("supabase");
  if (!token || req.headers.get("x-migrate-token") !== token) return;
  const status = supabaseStore("migration");
  const report: Record<string, any> = { startedAt: new Date().toISOString(), stores: {} };
  await status.setJSON("status", { ...report, state: "running" });
  for (const name of STORES) {
    const from = getStore({ name, consistency: "strong" });
    const to = supabaseStore(name);
    const r = { found: 0, copied: 0, existed: 0, failed: 0, errors: [] as string[] };
    try {
      const { blobs } = await from.list();
      r.found = blobs.length;
      await mapLimit(blobs, 12, async ({ key }) => {
        try {
          const v = await from.get(key, { type: "json" });
          if (v == null) return;
          if (await to.createJSON(key, v)) r.copied++; else r.existed++;
        } catch (e: any) {
          r.failed++;
          if (r.errors.length < 5) r.errors.push(`${key}: ${String(e?.message || e).slice(0, 120)}`);
        }
      });
    } catch (e: any) {
      r.errors.push(`list: ${String(e?.message || e).slice(0, 160)}`);
    }
    report.stores[name] = r;
    await status.setJSON("status", { ...report, state: "running" });
  }
  await status.setJSON("status", { ...report, state: "done", finishedAt: new Date().toISOString() });
};

export const config: Config = { background: true, path: "/api/admin/migrate", method: "POST" };
