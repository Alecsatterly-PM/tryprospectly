// Stores for Netlify Functions: Supabase when configured (SUPABASE_URL + SUPABASE_SECRET_KEY),
// otherwise Netlify Blobs. See lib/store.js.
import { getStore } from "@netlify/blobs";
import { openStore } from "./store.js";

export const appStore = (name) => openStore(name, () => getStore({ name, consistency: "strong" }));
