// Billing with Stripe: credit packs sold through Stripe-hosted Checkout, plus invoices that
// Prospectly sends from the Stripe Dashboard for bigger customers. Credits are only ever
// granted from verified Stripe webhooks (never from the success page).
//
// Env: STRIPE_SECRET_KEY (or a restricted key), STRIPE_WEBHOOK_SECRET, PUBLIC_URL.

import Stripe from "stripe";
import { grantCredits } from "./accounts.js";

export const API_VERSION = "2026-11-18.endive";

// The packages on the pricing page. lookup_key ties each one to its Stripe Price.
export const PACKS = [
  { key: "starter", lookupKey: "prospectly_credits_starter", name: "Starter", credits: 25, amount: 1900 },
  { key: "professional", lookupKey: "prospectly_credits_professional", name: "Professional", credits: 100, amount: 6900 },
  { key: "agency", lookupKey: "prospectly_credits_agency", name: "Agency", credits: 250, amount: 14900 },
  { key: "power", lookupKey: "prospectly_credits_power", name: "Power Sourcer", credits: 500, amount: 29900 },
];
export const packByKey = (k) => PACKS.find((p) => p.key === k) || null;

// Managed Payments (Stripe as merchant of record) is opt-in here: STRIPE_MANAGED_PAYMENTS=true.
const managedPayments = () => process.env.STRIPE_MANAGED_PAYMENTS === "true";

let client = null;
export function stripeClient(env = (k) => process.env[k]) {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) return null;
  if (!client) client = new Stripe(key, { apiVersion: API_VERSION, httpClient: Stripe.createFetchHttpClient(), appInfo: { name: "Prospectly", url: "https://tryprospectly.com" } });
  return client;
}

export class BillingError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.userFacing = true; }
}

// One Stripe Customer per Prospectly account, remembered on the account.
async function customerFor(stripe, store, user) {
  const acctKey = `a/${user.id}`;
  const acct = await store.get(acctKey, { type: "json" });
  if (acct?.stripeCustomerId) return acct.stripeCustomerId;
  const customer = await stripe.customers.create(
    { email: user.email || undefined, metadata: { prospectly_user_id: user.id } },
    { idempotencyKey: `customer-${user.id}` },
  );
  if (acct) await store.setJSON(acctKey, { ...acct, stripeCustomerId: customer.id });
  return customer.id;
}

function randomSuffix() {
  const a = "abcdefghijklmnopqrstuvwxyz";
  return Array.from({ length: 8 }, () => a[Math.floor(Math.random() * 26)]).join("");
}

// Start a Stripe-hosted Checkout for a credit pack. Returns the URL to send the buyer to.
export async function createCheckout({ store, user, packKey, origin }) {
  const stripe = stripeClient();
  if (!stripe) throw new BillingError("Payments aren't set up yet.", 503);
  if (!user?.id) throw new BillingError("Please sign in to buy credits.", 401);
  const pack = packByKey(packKey);
  if (!pack) throw new BillingError("Choose a credit package.");
  const prices = await stripe.prices.list({ lookup_keys: [pack.lookupKey], active: true, limit: 1 });
  const price = prices.data[0];
  if (!price) throw new BillingError("That package isn't available right now.", 503);
  const customer = await customerFor(stripe, store, user);
  const meta = { prospectly_user_id: user.id, pack: pack.key, credits: String(pack.credits) };
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer,
    client_reference_id: user.id,
    line_items: [{ price: price.id, quantity: 1 }],
    metadata: meta,
    payment_intent_data: { metadata: meta, description: `Prospectly ${pack.name}: ${pack.credits} credits` },
    ...(managedPayments()
      // Stripe as merchant of record (handles sales tax); it sends its own receipts.
      ? { managed_payments: { enabled: true } }
      : {
          managed_payments: { enabled: false },
          // A paid invoice + receipt for the buyer's records. Marked so the invoice.paid
          // handler doesn't grant these credits a second time.
          invoice_creation: { enabled: true, invoice_data: { metadata: { ...meta, source: "checkout" }, description: `${pack.credits} Prospectly credits` } },
        }),
    success_url: `${origin}/app?purchase=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/app?purchase=cancelled`,
    integration_identifier: `prospectly_credit_packs_${randomSuffix()}`,
  });
  return { url: session.url, id: session.id };
}

// ---- Webhooks ------------------------------------------------------------------------

export function verifyEvent(rawBody, signature, env = (k) => process.env[k]) {
  const stripe = stripeClient(env);
  const secret = env("STRIPE_WEBHOOK_SECRET");
  if (!stripe || !secret) throw new BillingError("Webhooks aren't configured.", 503);
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

// Credits for an invoice sent from the Dashboard: invoice metadata "credits", or the sum of
// line items whose Price (or Product) carries a "credits" metadata value, times quantity.
async function creditsForInvoice(stripe, invoice) {
  const direct = Number(invoice.metadata?.credits);
  if (direct > 0) return Math.round(direct);
  const lines = await stripe.invoices.listLineItems(invoice.id, { limit: 100, expand: ["data.pricing.price_details.price"] }).catch(() => ({ data: [] }));
  let total = 0;
  for (const line of lines.data) {
    const price = line.pricing?.price_details?.price;
    const per = Number(typeof price === "object" ? price?.metadata?.credits : NaN);
    if (per > 0) total += per * (line.quantity || 1);
  }
  return total;
}

async function userIdForCustomer(stripe, store, customerId) {
  if (!customerId) return null;
  const c = await stripe.customers.retrieve(customerId);
  if (c?.metadata?.prospectly_user_id) return c.metadata.prospectly_user_id;
  if (c?.email) return store.get(`e/${c.email.toLowerCase()}`, { type: "json" });
  return null;
}

// Apply one verified event. Every grant is keyed to the Stripe object id, so a re-sent
// event never adds credits twice.
export async function handleEvent(event, store) {
  const stripe = stripeClient();
  const obj = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      if (obj.mode !== "payment" || obj.payment_status === "unpaid") return { ignored: "not paid yet" };
      const userId = obj.metadata?.prospectly_user_id || obj.client_reference_id;
      const credits = Number(obj.metadata?.credits);
      if (!userId || !(credits > 0)) return { ignored: "no credits on session" };
      const pack = packByKey(obj.metadata?.pack);
      return grantCredits(store, {
        userId, amount: credits, ref: `stripe:${obj.id}`,
        note: `Purchased ${pack ? pack.name : "credit"} pack (${credits} credits)`,
      });
    }
    case "invoice.paid": {
      if (obj.metadata?.source === "checkout") return { ignored: "checkout receipt invoice" };
      const credits = await creditsForInvoice(stripe, obj);
      if (!(credits > 0)) return { ignored: "invoice has no credits" };
      const userId = obj.metadata?.prospectly_user_id || (await userIdForCustomer(stripe, store, obj.customer));
      if (!userId) {
        console.error(`invoice ${obj.id} paid but no Prospectly account matches customer ${obj.customer}`);
        return { ignored: "no matching account" };
      }
      return grantCredits(store, { userId, amount: credits, ref: `stripe:${obj.id}`, note: `Invoice ${obj.number || obj.id} paid (${credits} credits)` });
    }
    case "checkout.session.async_payment_failed":
      console.warn(`async payment failed for session ${obj.id}`);
      return { ignored: "payment failed" };
    default:
      return { ignored: event.type };
  }
}
