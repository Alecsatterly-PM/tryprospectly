// Local development server. On Netlify the same endpoints are served by
// netlify/functions/*.mts instead.
import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { validateRequest, executeRun, configInfo } from "./lib/runs.js";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.json({ limit: "200kb" }));
app.use(express.static(path.join(__dirname, "public")));

const runs = new Map();
const memoryStore = { setJSON: async (k, v) => void runs.set(k, v), get: async (k) => runs.get(k) ?? null };

app.get("/api/config", (_req, res) => res.json(configInfo((k) => process.env[k])));

app.post("/api/source/start", (req, res) => {
  const parsed = validateRequest(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  executeRun(memoryStore, parsed); // runs in the background, like a Netlify background function
  res.status(202).end();
});

app.get("/api/source/status", async (req, res) => {
  const run = await memoryStore.get(String(req.query.id || ""));
  if (!run) return res.status(404).json({ status: "pending" });
  res.json(run);
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  const mode = process.env.DEMO_MODE === "true" ? " (DEMO MODE: sample data, no API calls)" : "";
  console.log(`Sourcing agent running at http://localhost:${port}${mode}`);
});
