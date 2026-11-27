import { test } from "node:test";
import assert from "node:assert";
process.env.DEMO_MODE = "true"; // learning uses the no-AI fallback in tests
const { addSample, getStyle, saveStyle, styleBrief } = await import("../lib/style.js");
const mem = () => { const m = new Map(); return { m, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); } }; };
const user = { id: "u1" };
const msg = (i) => `Hey Sam,\n\nYour payments work caught my eye (${i}). We're building something close to it and I'd love to compare notes.\n\nOpen to a quick chat this week?\n\nCheers,\nAlec`;

test("learns a guide from the first message, then every two new ones", async () => {
  const store = mem();
  let r = await addSample(store, user, { channel: "email", subject: "Quick question", body: msg(1) });
  assert.equal(r.saved, true); assert.equal(r.learned, true);
  assert.match(r.style.guide, /Starts with "Hey/);
  assert.match(r.style.guide, /Alec/);
  r = await addSample(store, user, { channel: "email", body: msg(2) });
  assert.equal(r.learned, false);
  r = await addSample(store, user, { channel: "linkedin", body: msg(3) });
  assert.equal(r.learned, true);
  assert.equal((await getStyle(store, user)).samples.length, 3);
});

test("skips short, duplicate, and learning-off messages", async () => {
  const store = mem();
  assert.equal((await addSample(store, user, { body: "Hi, call me?" })).saved, false);
  await addSample(store, user, { body: msg(1) });
  assert.equal((await addSample(store, user, { body: msg(1) })).reason, "duplicate");
  await saveStyle(store, user, { learn: false });
  assert.equal((await addSample(store, user, { body: msg(2) })).reason, "learning is off");
});

test("recruiter edits are kept and fed to drafts with their own examples", async () => {
  const store = mem();
  await addSample(store, user, { channel: "email", body: msg(1) });
  await saveStyle(store, user, { guide: "Tone: playful\nClosing: Cheers, Alec" });
  const s = await getStyle(store, user);
  assert.equal(s.edited, true);
  const brief = styleBrief(s, "email");
  assert.match(brief, /Tone: playful/);
  assert.match(brief, /payments work caught my eye/);
  assert.equal(styleBrief(await getStyle(mem(), user), "email"), "");
});

test("forget samples keeps the guide", async () => {
  const store = mem();
  await addSample(store, user, { body: msg(1) });
  const out = await saveStyle(store, user, { clearSamples: true });
  assert.equal(out.sampleCount, 0);
  assert.ok(out.guide.length > 0);
});
