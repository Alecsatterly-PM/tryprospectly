// Writing style memory: a short, editable guide to how each recruiter writes outreach, learned
// from messages they wrote (or substantially rewrote) themselves. AI drafts follow it.
//
// Stored per user in the accounts store at `s/<uid>`:
//   { learn: true, guide: "…plain-text guide…", edited: bool, samples: [{ channel, subject, body, at }],
//     learnedFrom: <count>, updatedAt }

import { z } from "zod";
import { extractStructured } from "./claude.js";

const MAX_SAMPLES = 12; // most recent messages kept
const MAX_BODY = 2000;
const uidOf = (user) => user?.id || "local";
const key = (user) => `s/${uidOf(user)}`;

export class StyleError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.userFacing = true; }
}

export async function getStyle(store, user) {
  const s = (await store.get(key(user), { type: "json" }).catch(() => null)) || {};
  return { learn: s.learn !== false, guide: s.guide || "", edited: !!s.edited, samples: s.samples || [], learnedFrom: s.learnedFrom || 0, updatedAt: s.updatedAt || null };
}

// What the settings page shows (samples trimmed).
export function publicStyle(s) {
  return {
    learn: s.learn, guide: s.guide, edited: s.edited, updatedAt: s.updatedAt,
    sampleCount: s.samples.length,
    samples: s.samples.slice(-5).reverse().map((x) => ({ channel: x.channel, subject: x.subject || "", preview: x.body.slice(0, 220), at: x.at })),
  };
}

// The recruiter edits the guide or turns learning on/off.
export async function saveStyle(store, user, { guide, learn, clearSamples } = {}) {
  const s = await getStyle(store, user);
  if (typeof guide === "string") { s.guide = guide.trim().slice(0, 4000); s.edited = true; }
  if (typeof learn === "boolean") s.learn = learn;
  if (clearSamples) { s.samples = []; s.learnedFrom = 0; }
  s.updatedAt = Date.now();
  await store.setJSON(key(user), s);
  return publicStyle(s);
}

// A message the recruiter wrote themselves: keep it, and refresh the guide every few samples.
export async function addSample(store, user, { channel, subject, body }) {
  const text = String(body || "").trim();
  if (text.length < 40) return { saved: false, reason: "too short" };
  const s = await getStyle(store, user);
  if (!s.learn) return { saved: false, reason: "learning is off" };
  if (s.samples.some((x) => x.body === text.slice(0, MAX_BODY))) return { saved: false, reason: "duplicate" };
  s.samples = [...s.samples, { channel: channel === "linkedin" ? "linkedin" : "email", subject: String(subject || "").slice(0, 200), body: text.slice(0, MAX_BODY), at: Date.now() }].slice(-MAX_SAMPLES);
  const due = !s.guide || s.samples.length - Math.min(s.learnedFrom, s.samples.length) >= 2 || s.learnedFrom >= MAX_SAMPLES;
  if (due) {
    try {
      s.guide = await learnGuide(s);
      s.learnedFrom = s.samples.length;
      s.edited = false;
    } catch (err) {
      console.error("style learning", err.message);
    }
  }
  s.updatedAt = Date.now();
  await store.setJSON(key(user), s);
  return { saved: true, learned: due, style: publicStyle(s) };
}

const Guide = z.object({
  tone: z.string().describe("Overall tone in a few words, e.g. 'warm, direct, lightly informal'."),
  length: z.string().describe("Typical length and structure, e.g. '3 short paragraphs, 70-100 words'."),
  opening: z.string().describe("How they usually greet and open."),
  closing: z.string().describe("How they usually close and sign off, including their sign-off line."),
  habits: z.array(z.string()).describe("3-6 specific habits worth copying: phrasing, how they mention the role, the ask they make, formatting."),
  avoid: z.array(z.string()).describe("1-4 things they don't do (e.g. no exclamation marks, no emojis)."),
});

const LEARN_SYSTEM = `You study a recruiter's own outreach messages and write a short style guide another writer could follow
to sound like them. Describe how they write, not what the messages were about. Never include candidate names, company
names, job details or contact details in the guide. Be concrete and brief. If the current guide contains points the
recruiter wrote themselves, keep them unless the samples clearly contradict them.`;

export async function learnGuide(s) {
  const samples = s.samples.slice(-8);
  if (process.env.DEMO_MODE === "true" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) return heuristicGuide(samples);
  const user = [
    s.guide ? `CURRENT GUIDE\n${s.guide}\n` : "",
    "SAMPLES (newest last)",
    ...samples.map((x, i) => `--- ${i + 1} (${x.channel})${x.subject ? `\nSubject: ${x.subject}` : ""}\n${x.body}`),
  ].join("\n");
  const g = await extractStructured({ system: LEARN_SYSTEM, user, schema: Guide });
  return renderGuide(g);
}

export function renderGuide(g) {
  return [
    `Tone: ${g.tone}`,
    `Length: ${g.length}`,
    `Opening: ${g.opening}`,
    `Closing: ${g.closing}`,
    ...(g.habits || []).map((h) => `- ${h}`),
    ...(g.avoid || []).map((a) => `- Avoid: ${a}`),
  ].join("\n");
}

// No AI available (demo/local): a simple read of length, greeting and sign-off.
export function heuristicGuide(samples) {
  const words = samples.map((x) => x.body.split(/\s+/).filter(Boolean).length);
  const avg = Math.round(words.reduce((a, b) => a + b, 0) / Math.max(1, words.length));
  const first = (x) => x.body.split("\n").find((l) => l.trim()) || "";
  const last = (x) => x.body.trim().split("\n").filter((l) => l.trim()).slice(-1)[0] || "";
  const greet = first(samples[samples.length - 1]).split(/[ ,]/)[0] || "Hi";
  const sign = last(samples[samples.length - 1]);
  const exclaim = samples.some((x) => x.body.includes("!"));
  return renderGuide({
    tone: "friendly and to the point",
    length: `about ${avg} words`,
    opening: `Starts with "${greet} <first name>,"`,
    closing: `Signs off with "${sign.slice(0, 60)}"`,
    habits: ["Mentions why the person stood out before describing the role", "Ends with one clear ask"],
    avoid: exclaim ? [] : ["Exclamation marks"],
  });
}

// For the draft prompt: the guide plus up to two recent examples of their own writing.
export function styleBrief(s, channel) {
  if (!s || (!s.guide && !s.samples.length)) return "";
  const ex = [...s.samples].reverse().filter((x) => x.channel === channel).slice(0, 2);
  const examples = (ex.length ? ex : [...s.samples].reverse().slice(0, 2)).map((x) => x.body.slice(0, 700));
  return [
    "",
    "THE RECRUITER'S WRITING STYLE (write like them; this overrides general style rules where they differ)",
    s.guide || "",
    ...(examples.length ? ["", "Examples of messages they wrote (match the voice, not the content or names):", ...examples.map((e, i) => `--- Example ${i + 1}\n${e}`)] : []),
  ].join("\n");
}
