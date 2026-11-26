import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runSourcing } from "./lib/agent.js";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.json({ limit: "200kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/config", (_req, res) => {
  res.json({
    demo: process.env.DEMO_MODE === "true",
    hasPdlKey: !!process.env.PDL_API_KEY,
    hasAnthropicKey: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
  });
});

// Streams newline-delimited JSON events so the UI can show the agent's progress live.
app.post("/api/source", async (req, res) => {
  const { job = {}, options = {} } = req.body || {};
  if (!job.title?.trim() || !job.description?.trim()) {
    return res.status(400).json({ error: "Job title and description are required." });
  }
  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("Cache-Control", "no-cache");
  res.flushHeaders?.();
  const emit = (evt) => res.write(JSON.stringify(evt) + "\n");
  try {
    await runSourcing(job, options, emit);
  } catch (err) {
    console.error(err);
    emit({ type: "error", message: err?.message || String(err) });
  }
  res.end();
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  const mode = process.env.DEMO_MODE === "true" ? " (DEMO MODE: sample data, no API calls)" : "";
  console.log(`Sourcing agent running at http://localhost:${port}${mode}`);
});
