// Activity: one feed of what happened on your jobs while you were away. Team feedback on
// shared links, searches finishing, and weekly new-match alerts. Stored per user as a short
// list (newest first) at act/<uid>; act-seen/<uid> holds when they last opened the feed.
// Nothing here implies a message was sent: Prospectly drafts outreach but doesn't send it.

const MAX = 200;
const MERGE_MS = 30 * 60e3; // feedback from the same reviewer on the same job within this window is one entry
const uidOf = (user) => (typeof user === "string" ? user : user?.id || "local");
async function getJSON(store, key, fallback = null) { return (await store.get(key, { type: "json" }).catch(() => null)) ?? fallback; }
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const ACTIVITY_TYPES = ["feedback", "search", "alert"];

// Add an event. Feedback events from the same reviewer on the same job are folded into one
// ("Jordan reviewed 4 candidates") instead of one row per click.
export async function logActivity(store, user, evt, { now = Date.now() } = {}) {
  const uid = uidOf(user);
  if (!ACTIVITY_TYPES.includes(evt?.type)) return null;
  const key = `act/${uid}`;
  const list = await getJSON(store, key, []);
  if (evt.type === "feedback") {
    const prev = list[0];
    if (prev && prev.type === "feedback" && prev.projectId === evt.projectId && prev.rid === evt.rid && now - (prev.at || 0) < MERGE_MS) {
      const cands = { ...(prev.candidates || {}), [evt.candidateId]: { name: evt.candidate || "", vote: evt.vote || null, comment: !!evt.comment } };
      list[0] = { ...prev, name: evt.name || prev.name, candidates: cands, at: now };
      await store.setJSON(key, list);
      return list[0];
    }
    const { candidateId, candidate, vote, comment, ...rest } = evt;
    const item = { id: newId(), ...rest, candidates: { [candidateId]: { name: candidate || "", vote: vote || null, comment: !!comment } }, at: now };
    await store.setJSON(key, [item, ...list].slice(0, MAX));
    return item;
  }
  const item = { id: newId(), ...evt, at: now };
  await store.setJSON(key, [item, ...list].slice(0, MAX));
  return item;
}

// What the feed shows. Reviewer ids stay server side.
function publicItem(e) {
  const { rid, ...rest } = e;
  if (e.type !== "feedback") return rest;
  const c = Object.values(e.candidates || {});
  const votes = { yes: 0, maybe: 0, no: 0 };
  for (const x of c) if (x.vote) votes[x.vote]++;
  return { ...rest, candidates: undefined, people: c.length, names: c.map((x) => x.name).filter(Boolean).slice(0, 3), votes, comments: c.filter((x) => x.comment).length };
}

// Searches you started yourself are in the feed for the record but don't light up the badge.
const isNew = (e, seenAt) => !e.quiet && (e.at || 0) > seenAt;

export async function listActivity(store, user, { limit = 100 } = {}) {
  const uid = uidOf(user);
  const [list, seen] = await Promise.all([getJSON(store, `act/${uid}`, []), getJSON(store, `act-seen/${uid}`, { at: 0 })]);
  const seenAt = seen?.at || 0;
  return { items: list.slice(0, limit).map((e) => ({ ...publicItem(e), unread: isNew(e, seenAt) })), unread: list.filter((e) => isNew(e, seenAt)).length, seenAt };
}

export async function unreadCount(store, user) {
  const uid = uidOf(user);
  const [list, seen] = await Promise.all([getJSON(store, `act/${uid}`, []), getJSON(store, `act-seen/${uid}`, { at: 0 })]);
  return list.filter((e) => isNew(e, seen?.at || 0)).length;
}

export async function markActivitySeen(store, user, { now = Date.now() } = {}) {
  await store.setJSON(`act-seen/${uidOf(user)}`, { at: now });
  return { unread: 0, seenAt: now };
}
