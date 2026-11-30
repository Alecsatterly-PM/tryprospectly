import { test } from "node:test";
import assert from "node:assert";
const { joinWaitlist, waitlistCounts } = await import("../lib/waitlist.js");
const mem = () => { const m = new Map(); return { async get(k) { return m.get(k) ?? null; }, async setJSON(k, v) { m.set(k, v); }, async list({ prefix }) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; } }; };

test("Gmail waitlist: one entry per person, counted for admin", async () => {
  const s = mem();
  await joinWaitlist(s, { id: "u1", email: "a@x.com" }, "gmail");
  await joinWaitlist(s, { id: "u1", email: "a@x.com" }, "gmail");
  await joinWaitlist(s, { id: "u2" }, "gmail");
  assert.deepEqual(await waitlistCounts(s), { gmail: 2 });
  await assert.rejects(joinWaitlist(s, { id: "u1" }, "fax"), /Unknown feature/);
});
