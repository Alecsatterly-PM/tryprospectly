import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { verifyEvent, handleEvent } from "../../lib/billing.js";

// Stripe -> Prospectly. Verifies the signature on the raw body, then grants credits for
// paid Checkout Sessions and paid invoices (each payment applies once).
export default async (req: Request) => {
  let event;
  try {
    event = verifyEvent(await req.text(), req.headers.get("stripe-signature") || "");
  } catch (err: any) {
    console.error("stripe webhook rejected:", err?.message);
    return new Response("Invalid signature", { status: 400 });
  }
  try {
    const result = await handleEvent(event, getStore({ name: "accounts", consistency: "strong" }));
    console.log(`stripe ${event.type} ${event.id}:`, JSON.stringify(result));
    return Response.json({ received: true });
  } catch (err) {
    console.error(`stripe ${event.type} ${event.id} failed`, err);
    return new Response("Handler error", { status: 500 }); // Stripe retries
  }
};

export const config: Config = { path: "/api/stripe/webhook", method: "POST" };
