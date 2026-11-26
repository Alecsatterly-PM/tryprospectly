// Per-user workspace state: where each recruiter left off (connected careers site, the job
// they picked, their draft brief, scoring weights, starred candidates, last search).
// Stored on the server per account so it follows them across browsers and never leaks
// between people who share a computer.

export const STATE_KEYS = ["draft", "source", "ats", "weights", "starred", "credits", "lastRunId", "projectId"];
const MAX_BYTES = 200_000;

const keyFor = (user) => `u/${user?.id || "local"}`;

export async function getUserState(store, user) {
  const s = await store.get(keyFor(user), { type: "json" }).catch(() => null);
  return s && typeof s === "object" ? s : {};
}

// Merge a partial update; null deletes a key. Unknown keys are ignored.
export async function patchUserState(store, user, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw Object.assign(new Error("Invalid state."), { status: 400 });
  const state = await getUserState(store, user);
  for (const k of STATE_KEYS) {
    if (!(k in patch)) continue;
    if (patch[k] === null) delete state[k];
    else state[k] = patch[k];
  }
  state.updatedAt = Date.now();
  if (JSON.stringify(state).length > MAX_BYTES) throw Object.assign(new Error("Saved state is too large."), { status: 413 });
  await store.setJSON(keyFor(user), state);
  return state;
}
