import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { withAuth } from "../../lib/auth.js";
import { importJob } from "../../lib/importer.js";
import { nhStatus, startConnect, disconnect, companyJobs, cachedCompanyJobs, searchJobs, jobPosting } from "../../lib/nexthustle.js";

// GET -> { connected }.  GET ?view=jobs -> their companies' open jobs.  GET ?q= -> search all live jobs.
// POST { action: "connect", back } -> { url } to Next Hustle's consent page.
// POST { action: "disconnect" }.  POST { action: "import", id } -> brief fields from that job.
export default withAuth(async (req: Request, _ctx: unknown, user: any) => {
  const store = appStore("accounts");
  const h = { "Cache-Control": "no-store" };
  try {
    if (req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) || {};
      if (b.action === "connect") return Response.json(await startConnect(store, user, { back: b.back }), { headers: h });
      if (b.action === "disconnect") return Response.json(await disconnect(store, user), { headers: h });
      if (b.action === "import") {
        const { connected } = await nhStatus(store, user);
        if (!connected) return Response.json({ error: "Connect Next Hustle first." }, { status: 403 });
        const p = await jobPosting(b.id);
        const out = await importJob({ text: p.text });
        return Response.json({ job: { ...out.job, company: out.job.company || p.job.company || "" }, source: { type: "nexthustle", url: p.job.url, site: "Next Hustle", company: p.job.company, companyDomain: p.companyDomain } }, { headers: h });
      }
      return Response.json({ error: "Unknown action." }, { status: 400 });
    }
    const u = new URL(req.url);
    if (u.searchParams.get("view") === "jobs" && u.searchParams.get("cached")) {
      const c = await cachedCompanyJobs(store, user);
      if (c) return Response.json(c, { headers: h });
    }
    const status = await nhStatus(store, user);
    if (!status.connected) return Response.json({ ...status, companies: [], jobs: [] }, { headers: h });
    if (u.searchParams.get("view") === "jobs") return Response.json(await companyJobs(store, user), { headers: h });
    if (u.searchParams.has("q") || u.searchParams.has("company")) return Response.json({ connected: true, ...(await searchJobs(u.searchParams.get("q"), { company: u.searchParams.get("company") || "" })) }, { headers: h });
    return Response.json(status, { headers: h });
  } catch (err: any) {
    console.error("nexthustle", err);
    return Response.json({ error: err?.userFacing ? err.message : "Something went wrong with Next Hustle. Try again." }, { status: err?.status || 500 });
  }
});

export const config: Config = { path: "/api/me/nexthustle", method: ["GET", "POST"] };
