import type { Config } from "@netlify/functions";
import { checkTerms } from "../../lib/suggest.js";

// POST { title, location, mustHaves, niceToHaves } -> likely misspellings with corrections.
export default async (req: Request) => {
  const body = await req.json().catch(() => ({}));
  try {
    return Response.json(await checkTerms(body));
  } catch (err) {
    console.error(err);
    return Response.json({ corrections: [] });
  }
};

export const config: Config = { path: "/api/check-terms", method: "POST" };
