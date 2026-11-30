// "Notify me" for features that are coming (first: sending from your own Gmail inside
// Prospectly). One record per user per feature at wl/<feature>/<uid>, so the team can see
// demand and email the list on launch.
export const WAITLISTS = ["gmail"];
const uidOf = (user) => user?.id || "local";

export async function joinWaitlist(store, user, feature, { now = Date.now() } = {}) {
  if (!WAITLISTS.includes(feature)) throw Object.assign(new Error("Unknown feature."), { status: 400, userFacing: true });
  const key = `wl/${feature}/${uidOf(user)}`;
  const prev = await store.get(key, { type: "json" }).catch(() => null);
  if (!prev) await store.setJSON(key, { email: user?.email || null, at: now });
  return { ok: true, feature };
}

export async function waitlistCounts(store) {
  const out = {};
  for (const f of WAITLISTS) out[f] = (await store.list({ prefix: `wl/${f}/` })).blobs.length;
  return out;
}
