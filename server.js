// Local development server. On Netlify the same endpoints are served by
// netlify/functions/*.mts instead.
import "dotenv/config";
import express from "express";
import { accountOverview } from "./lib/admin-overview.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";
import { validateRequest, executeRun, configInfo, listRuns } from "./lib/runs.js";
import { createProfileCache } from "./lib/profile-cache.js";
import { listRequisitions } from "./lib/workday.js";
import { handleAtsJobs, importAtsJob } from "./lib/ats.js";
import { importJob } from "./lib/importer.js";
import { suggest, checkTerms, checkTitle } from "./lib/suggest.js";
import { expressAuth, requireAdmin } from "./lib/auth.js";
import { createCompanyDirectory } from "./lib/companies.js";
import { createShare, shareStatus, revokeShare, reviewView, addFeedback } from "./lib/share.js";
import { getStyle, publicStyle, saveStyle, addSample } from "./lib/style.js";
import { revealContact, draftMessage, draftSubject, contactPrices } from "./lib/outreach.js";
import { createCheckout, verifyEvent, handleEvent, setAutoTopup, publicAutoTopup } from "./lib/billing.js";
import { canSee, publicRun } from "./lib/runs.js";
import { getAccount, publicAccount, listProjects, getProject, getProjectWithFeedback, setShortlisted, listCandidates, getCandidate, listAccounts, grantCredits, addToProject } from "./lib/accounts.js";
import { getUserState, patchUserState } from "./lib/user-state.js";
import { listActivity, unreadCount, markActivitySeen } from "./lib/activity.js";
import { getAlert, listAlerts, setAlert } from "./lib/alerts.js";
import { joinWaitlist, waitlistCounts } from "./lib/waitlist.js";
import { nhStatus, startConnect, disconnect as nhDisconnect, companyJobs, cachedCompanyJobs, searchJobs, jobPosting, finishConnect } from "./lib/nexthustle.js";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Keep the raw body too: Stripe webhook signatures are checked against it.
app.use(express.json({ limit: "200kb", verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] })); // /pricing -> pricing.html, like Netlify
app.get("/guides", (_req, res) => res.sendFile(path.join(__dirname, "public", "guides.html")));
// The app lives at /app; / is the marketing landing page.
app.get("/app", (_req, res) => res.sendFile(path.join(__dirname, "public", "app.html")));
app.get(["/candidates", "/jobs"], (_req, res) => res.sendFile(path.join(__dirname, "public", "candidates.html")));
app.get("/account", (_req, res) => res.sendFile(path.join(__dirname, "public", "account.html")));
app.get("/activity", (_req, res) => res.sendFile(path.join(__dirname, "public", "activity.html")));
app.get(["/terms", "/privacy", "/refunds"], (req, res) => res.sendFile(path.join(__dirname, "public", `${req.path.slice(1)}.html`)));
app.get("/review/:token", (_req, res) => res.sendFile(path.join(__dirname, "public", "review.html")));
app.get("/api/review", async (req, res) => { try { res.set("Cache-Control", "no-store").json(await reviewView(accountsStore(), String(req.query.token || ""), companyDir())); } catch (err) { res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Something went wrong." }); } });
app.post("/api/review", async (req, res) => { try { res.json(await addFeedback(accountsStore(), (req.body || {}).token, req.body || {})); } catch (err) { res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Something went wrong." }); } });
app.post("/api/me/share", async (req, res) => {
  const b = req.body || {}; const origin = `${req.protocol}://${req.get("host")}`;
  try {
    if (!/^[\w-]{8,64}$/.test(String(b.projectId || ""))) return res.status(400).json({ error: "Invalid job." });
    if (b.action === "create") return res.json(await createShare(accountsStore(), req.user, b.projectId, origin, typeof b.name === "string" ? b.name : null));
    if (b.action === "revoke") return res.json(await revokeShare(accountsStore(), req.user, b.projectId));
    res.json(await shareStatus(accountsStore(), req.user, b.projectId, origin));
  } catch (err) { res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Something went wrong." }); }
});
app.get(["/login", "/signup"], (_req, res) => res.sendFile(path.join(__dirname, "public", "login.html")));

// Everything under /api needs a signed-in user, except settings and the admin log (passcode).
const auth = expressAuth();
app.use("/api", (req, res, next) => (req.path === "/config" || req.path.startsWith("/admin/") || req.path === "/stripe/webhook" || req.path === "/review" || req.path === "/nexthustle/callback" ? next() : auth(req, res, next)));

const runs = new Map();
const memoryStore = {
  setJSON: async (k, v) => void runs.set(k, v),
  get: async (k) => runs.get(k) ?? null,
  list: async () => ({ blobs: [...runs.keys()].map((key) => ({ key })) }),
};

// Locally, purchased PDL profiles are kept in .data/pdl-profiles (git-ignored),
// mirroring the "pdl-profiles" Netlify Blobs store used in production.
function fileStore(dir) {
  const file = (key) => path.join(dir, encodeURIComponent(key) + ".json");
  return {
    async setJSON(key, value) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file(key), JSON.stringify(value));
    },
    async get(key) {
      try { return JSON.parse(await fs.readFile(file(key), "utf8")); } catch { return null; }
    },
    async delete(key) { await fs.rm(file(key), { force: true }); },
    async list({ prefix = "" } = {}) {
      const names = await fs.readdir(dir).catch(() => []);
      const keys = names.filter((n) => n.endsWith(".json")).map((n) => decodeURIComponent(n.slice(0, -5)));
      return { blobs: keys.filter((k) => k.startsWith(prefix)).map((key) => ({ key })) };
    },
  };
}
const profileCache = () => createProfileCache(fileStore(path.join(__dirname, ".data", "pdl-profiles")), fileStore(path.join(__dirname, ".data", "enrichment-needed")));

const accountsStore = () => fileStore(path.join(__dirname, ".data", "accounts"));
const companyDir = () => createCompanyDirectory(fileStore(path.join(__dirname, ".data", "company-directory")));
app.get("/api/me/account", async (req, res) => { const a = await getAccount(accountsStore(), req.user); res.json({ ...publicAccount(a), autoTopup: publicAutoTopup(a) }); });
app.get("/api/me/activity", async (req, res) => res.json(req.query.count ? { unread: await unreadCount(accountsStore(), req.user) } : await listActivity(accountsStore(), req.user)));
app.post("/api/me/activity", async (req, res) => res.json(await markActivitySeen(accountsStore(), req.user)));
app.get("/api/me/alerts", async (req, res) => {
  try { res.json(req.query.project ? await getAlert(accountsStore(), req.user, String(req.query.project)) : { alerts: await listAlerts(accountsStore(), req.user) }); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.post("/api/me/alerts", async (req, res) => {
  try { res.json(await setAlert(accountsStore(), req.user, req.body || {})); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.get("/api/nexthustle/callback", async (req, res) => {
  const to = await finishConnect(accountsStore(), { code: req.query.code, state: req.query.state, error: req.query.error }).catch(() => "/app?new=1&nh=error");
  res.redirect(302, to);
});
app.get("/api/me/nexthustle", async (req, res) => {
  try {
    if (req.query.view === "jobs" && req.query.cached) { const c = await cachedCompanyJobs(accountsStore(), req.user); if (c) return res.json(c); }
    const st = await nhStatus(accountsStore(), req.user);
    if (!st.connected) return res.json({ ...st, companies: [], jobs: [] });
    if (req.query.view === "jobs") return res.json(await companyJobs(accountsStore(), req.user));
    if (req.query.q !== undefined || req.query.company !== undefined) return res.json({ connected: true, ...(await searchJobs(String(req.query.q || ""), { company: String(req.query.company || "") })) });
    res.json(st);
  } catch (err) { res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Something went wrong with Next Hustle." }); }
});
app.post("/api/me/nexthustle", async (req, res) => {
  const b = req.body || {};
  try {
    if (b.action === "connect") return res.json(await startConnect(accountsStore(), req.user, { back: b.back }));
    if (b.action === "disconnect") return res.json(await nhDisconnect(accountsStore(), req.user));
    if (b.action === "import") {
      const p = await jobPosting(b.id);
      const out = await importJob({ text: p.text });
      return res.json({ job: { ...out.job, company: out.job.company || p.job.company || "" }, source: { type: "nexthustle", url: p.job.url, site: "Next Hustle", company: p.job.company } });
    }
    res.status(400).json({ error: "Unknown action." });
  } catch (err) { res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Something went wrong with Next Hustle." }); }
});
app.get("/api/me/projects", async (req, res) => {
  if (req.query.id) { const p = await getProjectWithFeedback(accountsStore(), req.user, String(req.query.id)); return p ? res.json(p) : res.status(404).json({ error: "Not found." }); }
  res.json({ projects: await listProjects(accountsStore(), req.user, companyDir()) });
});
app.post("/api/me/projects", async (req, res) => {
  try { const b = req.body || {}; res.json(b.action === "add" ? await addToProject(accountsStore(), req.user, b) : await setShortlisted(accountsStore(), req.user, b)); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.get("/api/me/candidates", async (req, res) => {
  if (req.query.id) { const c = await getCandidate(accountsStore(), req.user, String(req.query.id), fileStore(path.join(__dirname, ".data", "pdl-profiles")), companyDir(), fileStore(path.join(__dirname, ".data", "suggest-cache"))); return c ? res.json(c) : res.status(404).json({ error: "Not found." }); }
  res.json({ candidates: await listCandidates(accountsStore(), req.user, companyDir()) });
});
// Admin routes: Next Hustle staff only (a verified @nexthustle.com email).
const adminGate = async (req, res, next) => {
  try { req.admin = await requireAdmin(req.get("authorization")); next(); } catch (err) { res.status(err.status || 401).json({ error: err.message, auth: err.status === 401 }); }
};
app.use("/api/admin", adminGate);
app.get("/api/admin/accounts", async (req, res) => { const { rows, generatedAt } = await accountOverview(accountsStore()); res.json({ accounts: rows, generatedAt, waitlists: await waitlistCounts(accountsStore()) }); });
app.post("/api/admin/accounts", async (req, res) => {
  try { res.json(await grantCredits(accountsStore(), req.body || {})); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.post("/api/billing/checkout", async (req, res) => {
  try {
    const origin = process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`;
    res.json(await createCheckout({ store: accountsStore(), user: req.user || { id: "local" }, packKey: req.body?.pack, origin, autoTopup: req.body?.autoTopup }));
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Couldn't start checkout. Please try again." });
  }
});
app.post("/api/me/outreach", async (req, res) => {
  const b = req.body || {};
  try {
    if (b.action === "contact") return res.json(await revealContact({ accounts: accountsStore(), cache: fileStore(path.join(__dirname, ".data", "contact-cache")), profiles: fileStore(path.join(__dirname, ".data", "pdl-profiles")), user: req.user, candidateId: b.candidateId, want: b.want }));
    if (b.action === "prices") return res.json({ prices: contactPrices() });
    if (b.action === "notify") return res.json(await joinWaitlist(accountsStore(), req.user, String(b.sender || "")));
    if (b.action === "sample") return res.json(await addSample(accountsStore(), req.user, b));
    if (b.action === "style") return res.json(publicStyle(await getStyle(accountsStore(), req.user)));
    if (b.action === "style-save") return res.json(await saveStyle(accountsStore(), req.user, b));
    if (b.action === "subject") return res.json(await draftSubject({ accounts: accountsStore(), user: req.user, candidateId: b.candidateId, projectId: b.projectId, body: b.body }));
    if (b.action === "draft") return res.json(await draftMessage({ accounts: accountsStore(), user: req.user, candidateId: b.candidateId, projectId: b.projectId, channel: b.channel === "linkedin" ? "linkedin" : "email", recruiter: b.recruiter || {} }));
    res.status(400).json({ error: "Unknown action." });
  } catch (err) { console.error(err); res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Something went wrong. Please try again." }); }
});
app.post("/api/billing/auto-topup", async (req, res) => {
  try { res.json(await setAutoTopup(accountsStore(), req.user || { id: "local" }, req.body || {})); } catch (err) { res.status(err.status || 500).json({ error: err.userFacing ? err.message : "Couldn't update auto top-up." }); }
});
app.post("/api/stripe/webhook", async (req, res) => {
  let event;
  try { event = await verifyEvent(req.rawBody, req.get("stripe-signature") || "", accountsStore()); } catch (err) { return res.status(400).send("Invalid signature"); }
  try { console.log(event.type, JSON.stringify(await handleEvent(event, accountsStore()))); res.json({ received: true }); } catch (err) { console.error(err); res.status(500).send("Handler error"); }
});
const userStore = () => fileStore(path.join(__dirname, ".data", "user-state"));
app.get("/api/me/state", async (req, res) => res.set("Cache-Control", "no-store").json(await getUserState(userStore(), req.user)));
app.patch("/api/me/state", async (req, res) => {
  try { res.json(await patchUserState(userStore(), req.user, req.body)); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

app.get("/api/config", (_req, res) => res.json(configInfo((k) => process.env[k])));

app.post("/api/source/start", (req, res) => {
  const parsed = validateRequest(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  executeRun(memoryStore, { ...parsed, user: req.user }, profileCache(), null, accountsStore(), companyDir()); // runs in the background, like a Netlify background function
  res.status(202).end();
});

app.get("/api/source/status", async (req, res) => {
  const run = await memoryStore.get(String(req.query.id || ""));
  if (!run || !canSee(run, req.user)) return res.status(404).json({ status: "pending" });
  res.json(publicRun(run));
});

app.get("/api/suggest", async (req, res) => res.json(await suggest(String(req.query.field || ""), String(req.query.q || ""))));
app.post("/api/title-check", async (req, res) => {
  try { res.json(await checkTitle(req.body || {})); } catch (err) { console.error(err); res.json({ status: "unknown" }); }
});
app.post("/api/check-terms", async (req, res) => {
  try { res.json(await checkTerms(req.body)); } catch (err) { console.error(err); res.json({ corrections: [] }); }
});

app.get("/api/workday/requisitions", async (_req, res) => res.json(await listRequisitions()));

const atsError = (res, err) => {
  if (!err.userFacing) console.error(err);
  res.status(err.userFacing ? 400 : 502).json({ error: err.userFacing ? err.message : "Couldn't load jobs from that careers site. Try again, or import a single job from the Job link tab." });
};
app.get("/api/ats/jobs", async (req, res) => {
  try { res.json(await handleAtsJobs(req.query)); } catch (err) { atsError(res, err); }
});
app.post("/api/ats/jobs", async (req, res) => {
  try { res.json(await importAtsJob(req.body || {}, importJob)); } catch (err) { atsError(res, err); }
});

app.post("/api/import-job", async (req, res) => {
  try {
    res.json(await importJob({ url: req.body?.url, text: req.body?.text }));
  } catch (err) {
    console.error(err);
    res.status(err.userFacing ? 400 : 500).json({ error: err.userFacing ? err.message : "Couldn't import that job. Try pasting the job text instead." });
  }
});

app.get("/api/admin/runs", async (req, res) => {
  if (req.query.id) {
    const run = await memoryStore.get(String(req.query.id));
    return run ? res.json(run) : res.status(404).json({ error: "Not found." });
  }
  res.json({ runs: await listRuns(memoryStore), savedProfiles: await profileCache().size().catch(() => null) });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  const mode = process.env.DEMO_MODE === "true" ? " (DEMO MODE: sample data, no API calls)" : "";
  console.log(`Prospectly running at http://localhost:${port}${mode}`);
});
