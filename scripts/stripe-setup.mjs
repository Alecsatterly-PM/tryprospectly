// One-time (re-runnable) Stripe setup for Prospectly.
//   STRIPE_SECRET_KEY=sk_... node scripts/stripe-setup.mjs [--webhook https://your-site/api/stripe/webhook]
// Creates a Product + one-time Price per credit pack (found again later by lookup_key), and
// optionally the webhook endpoint. Re-running never duplicates anything.
import Stripe from "stripe";
import { PACKS, API_VERSION } from "../lib/billing.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: API_VERSION, httpClient: Stripe.createFetchHttpClient() });
const WEBHOOK_EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "payment_intent.succeeded", "payment_intent.payment_failed"];

for (const pack of PACKS) {
  const found = await stripe.prices.list({ lookup_keys: [pack.lookupKey], limit: 1 });
  if (found.data[0]) { console.log(`✓ ${pack.name}: ${found.data[0].id} (exists)`); continue; }
  const product = await stripe.products.create(
    { name: `Prospectly ${pack.name}: ${pack.credits} credits`, description: `${pack.credits} credits to unlock candidate profiles on Prospectly. 1 credit per new candidate.`, metadata: { credits: String(pack.credits), pack: pack.key } },
    { idempotencyKey: `product-${pack.lookupKey}` },
  );
  const price = await stripe.prices.create(
    { product: product.id, currency: "usd", unit_amount: pack.amount, lookup_key: pack.lookupKey, metadata: { credits: String(pack.credits), pack: pack.key } },
    { idempotencyKey: `price-${pack.lookupKey}` },
  );
  console.log(`+ ${pack.name}: ${price.id}`);
}

const i = process.argv.indexOf("--webhook");
if (i > 0) {
  const url = process.argv[i + 1];
  const existing = (await stripe.webhookEndpoints.list({ limit: 100 })).data.find((w) => w.url === url);
  if (existing) {
    await stripe.webhookEndpoints.update(existing.id, { enabled_events: WEBHOOK_EVENTS });
    console.log(`✓ webhook ${existing.id} exists for ${url} (signing secret is in the Dashboard)`);
  } else {
    const wh = await stripe.webhookEndpoints.create({ url, enabled_events: WEBHOOK_EVENTS, api_version: API_VERSION, description: "Prospectly credits" });
    console.log(`+ webhook ${wh.id} for ${url}`);
    console.log(`WEBHOOK_SECRET=${wh.secret}`);
  }
}
