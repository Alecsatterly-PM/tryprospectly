// Billing with Stripe: recruiters buy credit packs in Prospectly (Stripe-hosted Checkout) and can
// turn on auto top-up, which charges their saved card for the same pack whenever their balance
// drops below a level they pick. Credits are granted from verified Stripe webhooks (and, for an
// auto top-up, also from Stripe's own confirmation of the charge); every grant is keyed to the
// Stripe object id so it can only apply once.
//
// Env: STRIPE_SECRET_KEY (or a restricted key), STRIPE_WEBHOOK_SECRET, PUBLIC_URL.

import Stripe from "stripe";
import { grantCredits, getAccount, balanceOf, patchAccount } from "./accounts.js";

export const API_VERSION = "2026-11-18.endive";

// The packages on the pricing page. lookup_key ties each one to its Stripe Price.
export const PACKS = [
  { key: "starter", lookupKey: "prospectly_credits_starter", name: "Starter", credits: 25, amount: 1900 },
  { key: "professional", lookupKey: "prospectly_credits_professional", name: "Professional", credits: 100, amount: 6900 },
  { key: "agency", lookupKey: "prospectly_credits_agency", name: "Agency", credits: 250, amount: 14900 },
  { key: "power", lookupKey: "prospectly_credits_power", name: "Power Sourcer", credits: 500, amount: 29900 },
];
export const packByKey = (k) => PACKS.find((p) => p.key === k) || null;
export const TOPUP_THRESHOLDS = [5, 10, 25, 50];
const TOPUP_RETRY_MS = 15 * 60 * 1000; // don't fire another top-up while one is in flight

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

const acctKey = (uid) => `a/${uid}`;
// Apply fn to the account and save only the non-credit fields it changed (credits are only
// ever changed through applyCredits, so a payment landing at the same time can't be lost).
async function updateAccount(store, uid, fn) {
  const acct = await getAccount(store, { id: uid });
  const next = fn(structuredClone(acct)) || acct;
  const changed = {};
  for (const [k, v] of Object.entries(next)) {
    if (["used", "granted", "ledger"].includes(k)) continue;
    if (JSON.stringify(v) !== JSON.stringify(acct[k])) changed[k] = v;
  }
  if (!Object.keys(changed).length) return next;
  const saved = await patchAccount(store, uid, changed);
  return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : next;
}

// Test or live, from the key in use. Customers and saved cards only exist in the mode they were
// made in, so they're remembered together with it.
export const stripeMode = (key = process.env.STRIPE_SECRET_KEY || "") => (/^(sk|rk)_live_/.test(key) ? "live" : "test");

// One Stripe Customer per Prospectly account (per mode), remembered on the account.
async function customerFor(stripe, store, user) {
  const acct = await getAccount(store, user);
  const mode = stripeMode();
  if (acct.stripeCustomerId && (acct.stripeMode || "test") === mode) return acct.stripeCustomerId;
  const customer = await stripe.customers.create(
    { email: user.email || undefined, metadata: { prospectly_user_id: user.id } },
    { idempotencyKey: `customer-${mode}-${user.id}` },
  );
  // A card saved in the other mode can't be charged here: auto top-up needs a fresh purchase.
  await updateAccount(store, user.id, (a) => ({
    ...a, stripeCustomerId: customer.id, stripeMode: mode,
    ...(a.stripeCustomerId && (a.stripeMode || "test") !== mode ? { autoTopup: { ...(a.autoTopup || {}), enabled: false, paymentMethodId: null } } : {}),
  }));
  return customer.id;
}

// The Stripe Price for a pack, found by lookup_key; created the first time it's needed (e.g. the
// first purchase after switching to live mode). Idempotent, so two buyers at once can't duplicate it.
async function priceFor(stripe, pack) {
  const found = await stripe.prices.list({ lookup_keys: [pack.lookupKey], active: true, limit: 1 });
  if (found.data[0]) return found.data[0];
  const product = await stripe.products.create(
    { name: `Prospectly ${pack.name}: ${pack.credits} credits`, description: `${pack.credits} credits to unlock candidate profiles on Prospectly. 1 credit per new candidate.`, metadata: { credits: String(pack.credits), pack: pack.key } },
    { idempotencyKey: `product-${pack.lookupKey}-v1` },
  );
  return stripe.prices.create(
    { product: product.id, currency: "usd", unit_amount: pack.amount, lookup_key: pack.lookupKey, metadata: { credits: String(pack.credits), pack: pack.key } },
    { idempotencyKey: `price-${pack.lookupKey}-v1` },
  );
}

function randomSuffix() {
  const a = "abcdefghijklmnopqrstuvwxyz";
  return Array.from({ length: 8 }, () => a[Math.floor(Math.random() * 26)]).join("");
}

// Start a Stripe-hosted Checkout for a credit pack. With autoTopup, the card is also saved for
// future automatic top-ups (Checkout shows the customer that it's being saved).
export async function createCheckout({ store, user, packKey, origin, autoTopup = null }) {
  const stripe = stripeClient();
  if (!stripe) throw new BillingError("Payments aren't set up yet.", 503);
  if (!user?.id) throw new BillingError("Please sign in to buy credits.", 401);
  const pack = packByKey(packKey);
  if (!pack) throw new BillingError("Choose a credit package.");
  const threshold = autoTopup ? Number(autoTopup.threshold) : null;
  if (autoTopup && !TOPUP_THRESHOLDS.includes(threshold)) throw new BillingError("Choose when auto top-up should kick in.");
  // Payment confirmations must reach us before anyone can pay (sets itself up on first use).
  await ensureWebhook(store, origin).catch((err) => { console.error("stripe webhook setup", err); throw new BillingError("Payments aren't ready yet. Please try again in a minute.", 503); });
  const price = await priceFor(stripe, pack).catch((err) => { console.error("stripe price", err); return null; });
  if (!price) throw new BillingError("That package isn't available right now.", 503);
  const customer = await customerFor(stripe, store, user);
  const meta = { prospectly_user_id: user.id, pack: pack.key, credits: String(pack.credits), ...(threshold ? { auto_topup_threshold: String(threshold) } : {}) };
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer,
    client_reference_id: user.id,
    line_items: [{ price: price.id, quantity: 1 }],
    metadata: meta,
    payment_intent_data: {
      metadata: meta,
      description: `Prospectly ${pack.name}: ${pack.credits} credits`,
      ...(threshold ? { setup_future_usage: "off_session" } : {}),
    },
    ...(threshold ? { custom_text: { submit: { message: `Auto top-up: when your balance drops below ${threshold} credits, this card is charged $${pack.amount / 100} for ${pack.credits} more. Turn it off anytime in Prospectly.` } } } : {}),
    managed_payments: { enabled: managedPayments() },
    success_url: `${origin}/app?purchase=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/app?purchase=cancelled`,
    integration_identifier: `prospectly_credit_packs_${randomSuffix()}`,
  });
  return { url: session.url, id: session.id };
}

// ---- Auto top-up ------------------------------------------------------------------------

export function publicAutoTopup(acct) {
  const t = acct?.autoTopup;
  if (!t) return { enabled: false, cardOnFile: false };
  const pack = packByKey(t.pack);
  const sameMode = (acct.stripeMode || "test") === stripeMode();
  return {
    enabled: !!t.enabled && sameMode, cardOnFile: !!t.paymentMethodId && sameMode, pack: t.pack, packName: pack?.name, credits: pack?.credits,
    price: pack ? pack.amount / 100 : null, threshold: t.threshold, card: t.card || null,
    lastError: t.lastError || null, lastTopupAt: t.lastTopupAt || null,
  };
}

// Change or turn off auto top-up. Turning it on needs a card saved from a previous checkout.
export async function setAutoTopup(store, user, { enabled, pack, threshold }) {
  if (!user?.id) throw new BillingError("Please sign in.", 401);
  const acct = await getAccount(store, user);
  if (!enabled) {
    const next = await updateAccount(store, user.id, (a) => ({ ...a, autoTopup: { ...(a.autoTopup || {}), enabled: false } }));
    return publicAutoTopup(next);
  }
  if (!acct.autoTopup?.paymentMethodId) throw new BillingError("Buy a pack with auto top-up switched on to save a card first.");
  const p = packByKey(pack || acct.autoTopup.pack);
  const th = Number(threshold ?? acct.autoTopup.threshold);
  if (!p || !TOPUP_THRESHOLDS.includes(th)) throw new BillingError("Choose a pack and when to top up.");
  const next = await updateAccount(store, user.id, (a) => ({ ...a, autoTopup: { ...a.autoTopup, enabled: true, pack: p.key, threshold: th, lastError: null } }));
  // Already below the new level? Top up now.
  maybeAutoTopup(store, user.id).catch((e) => console.error("auto top-up", e));
  return publicAutoTopup(next);
}

// Charge the saved card for the chosen pack when the balance is below the threshold.
export async function maybeAutoTopup(store, uid) {
  const stripe = stripeClient();
  if (!stripe || !uid) return { skipped: "billing off" };
  const acct = await getAccount(store, { id: uid });
  const t = acct.autoTopup;
  if (!t?.enabled || !t.paymentMethodId || !acct.stripeCustomerId) return { skipped: "not enabled" };
  if ((acct.stripeMode || "test") !== stripeMode()) return { skipped: "card saved in the other Stripe mode" };
  if (balanceOf(acct) >= t.threshold) return { skipped: "balance ok" };
  if (t.pendingAt && Date.now() - t.pendingAt < TOPUP_RETRY_MS) return { skipped: "already in progress" };
  const pack = packByKey(t.pack);
  if (!pack) return { skipped: "unknown pack" };

  // Claim the slot before charging so two searches finishing together can't both charge.
  const window = Math.floor(Date.now() / TOPUP_RETRY_MS);
  await updateAccount(store, uid, (a) => ({ ...a, autoTopup: { ...a.autoTopup, pendingAt: Date.now() } }));
  const meta = { prospectly_user_id: uid, pack: pack.key, credits: String(pack.credits), auto_topup: "true" };
  try {
    const pi = await stripe.paymentIntents.create(
      {
        amount: pack.amount, currency: "usd", customer: acct.stripeCustomerId, payment_method: t.paymentMethodId,
        off_session: true, confirm: true, automatic_payment_methods: { enabled: true, allow_redirects: "never" },
        description: `Prospectly auto top-up: ${pack.credits} credits`, metadata: meta,
      },
      { idempotencyKey: `topup-${uid}-${window}` },
    );
    if (pi.status === "succeeded") {
      await grantCredits(store, { userId: uid, amount: pack.credits, ref: `stripe:${pi.id}`, note: `Auto top-up: ${pack.name} pack (${pack.credits} credits)` });
      await updateAccount(store, uid, (a) => ({ ...a, autoTopup: { ...a.autoTopup, pendingAt: null, lastError: null, lastTopupAt: Date.now() } }));
    }
    return { status: pi.status, id: pi.id };
  } catch (err) {
    // Declined or needs the cardholder (e.g. 3-D Secure): pause auto top-up and tell them.
    const msg = err?.code === "authentication_required"
      ? "Your bank needs you to confirm the payment. Buy a pack to update your card."
      : err?.raw?.message || err?.message || "The card was declined.";
    await updateAccount(store, uid, (a) => ({ ...a, autoTopup: { ...a.autoTopup, enabled: false, pendingAt: null, lastError: msg, failedAt: Date.now() } }));
    console.warn(`auto top-up failed for ${uid}: ${msg}`);
    return { failed: msg };
  }
}

// ---- Webhooks ------------------------------------------------------------------------

// Check a webhook's signature against the secret Prospectly saved when it created the
// webhook (see ensureWebhook), or STRIPE_WEBHOOK_SECRET from Netlify.
export async function verifyEvent(rawBody, signature, store = null, env = (k) => process.env[k]) {
  const stripe = stripeClient(env);
  if (!stripe) throw new BillingError("Webhooks aren't configured.", 503);
  const saved = store ? await store.get(webhookKey(stripeMode(env("STRIPE_SECRET_KEY") || "")), { type: "json" }).catch(() => null) : null;
  const secrets = [saved?.secret, env("STRIPE_WEBHOOK_SECRET")].filter(Boolean);
  if (!secrets.length) throw new BillingError("Webhooks aren't configured.", 503);
  let lastErr;
  for (const secret of secrets) {
    try { return stripe.webhooks.constructEvent(rawBody, signature, secret); } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

export const WEBHOOK_EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "payment_intent.succeeded", "payment_intent.payment_failed"];
const webhookKey = (mode) => `cfg/stripe-webhook/${mode}`;

// Make sure Stripe sends payment events to Prospectly in the current mode. The first time (e.g.
// right after switching to live keys) Prospectly creates the webhook endpoint itself and keeps
// its signing secret server-side, so nobody has to copy it into Netlify.
let webhookChecked = null;
export async function ensureWebhook(store, origin) {
  const stripe = stripeClient();
  const mode = stripeMode();
  if (!stripe || webhookChecked === mode) return;
  const url = `${(process.env.PUBLIC_URL || origin || "https://tryprospectly.com").replace(/\/$/, "")}/api/stripe/webhook`;
  const saved = await store.get(webhookKey(mode), { type: "json" }).catch(() => null);
  if (saved?.id) {
    const ep = await stripe.webhookEndpoints.retrieve(saved.id).catch(() => null);
    if (ep && ep.status !== "disabled") { webhookChecked = mode; return; }
  }
  // Test mode already has a webhook configured by hand (STRIPE_WEBHOOK_SECRET); leave it alone.
  if (mode === "test" && process.env.STRIPE_WEBHOOK_SECRET) { webhookChecked = mode; return; }
  const wh = await stripe.webhookEndpoints.create(
    { url, enabled_events: WEBHOOK_EVENTS, api_version: API_VERSION, description: "Prospectly credits (created automatically)" },
    { idempotencyKey: `webhook-${mode}-${url}-v1` },
  );
  await store.setJSON(webhookKey(mode), { id: wh.id, secret: wh.secret, url, createdAt: Date.now() });
  console.log(`stripe ${mode} webhook ${wh.id} created for ${url}`);
  webhookChecked = mode;
}

// Remember the card saved at checkout for auto top-up.
async function saveTopupCard(stripe, store, session, userId) {
  const threshold = Number(session.metadata?.auto_topup_threshold);
  if (!threshold || !session.payment_intent) return;
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent.id;
  const pi = await stripe.paymentIntents.retrieve(piId, { expand: ["payment_method"] });
  const pm = pi.payment_method;
  if (!pm?.id) return;
  const card = pm.card ? { brand: pm.card.brand, last4: pm.card.last4, exp: `${pm.card.exp_month}/${String(pm.card.exp_year).slice(-2)}` } : { brand: pm.type, last4: null };
  await updateAccount(store, userId, (a) => ({
    ...a,
    stripeCustomerId: a.stripeCustomerId || (typeof session.customer === "string" ? session.customer : session.customer?.id),
    autoTopup: { enabled: true, pack: session.metadata.pack, threshold, paymentMethodId: pm.id, card, lastError: null, pendingAt: null, savedAt: Date.now() },
  }));
}

// Apply one verified event. Grants are keyed to the Stripe object id, so a re-sent event (or a
// grant already made when the top-up charge succeeded) never adds credits twice.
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
      const result = await grantCredits(store, {
        userId, amount: credits, ref: `stripe:${obj.id}`,
        note: `Purchased ${pack ? pack.name : "credit"} pack (${credits} credits)`,
      });
      if (stripe) await saveTopupCard(stripe, store, obj, userId);
      return result;
    }
    case "checkout.session.async_payment_failed":
      console.warn(`async payment failed for session ${obj.id}`);
      return { ignored: "payment failed" };
    case "payment_intent.succeeded": {
      // Only auto top-ups; Checkout purchases are granted from the session events above.
      if (obj.metadata?.auto_topup !== "true") return { ignored: "not an auto top-up" };
      const userId = obj.metadata.prospectly_user_id;
      const credits = Number(obj.metadata.credits);
      const pack = packByKey(obj.metadata.pack);
      const result = await grantCredits(store, { userId, amount: credits, ref: `stripe:${obj.id}`, note: `Auto top-up: ${pack ? pack.name : "credit"} pack (${credits} credits)` });
      await updateAccount(store, userId, (a) => ({ ...a, autoTopup: { ...(a.autoTopup || {}), pendingAt: null, lastError: null, lastTopupAt: Date.now() } }));
      return result;
    }
    case "payment_intent.payment_failed": {
      if (obj.metadata?.auto_topup !== "true") return { ignored: "not an auto top-up" };
      const msg = obj.last_payment_error?.message || "The card was declined.";
      await updateAccount(store, obj.metadata.prospectly_user_id, (a) => ({ ...a, autoTopup: { ...(a.autoTopup || {}), enabled: false, pendingAt: null, lastError: msg, failedAt: Date.now() } }));
      return { paused: msg };
    }
    default:
      return { ignored: event.type };
  }
}
