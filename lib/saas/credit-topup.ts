/**
 * ZOOKA Credits — buying credits, in Stripe TEST mode only.
 *
 * Owner order 2026-12-03: credits are usage units at 100 per USD, sold in fixed packs, and the
 * purchase flow must be finished and proven without taking a real charge. So the whole path runs
 * on a separate test-mode key and a separate test webhook secret, behind its own switch:
 *
 *  - CREDITS_TOPUP_ENABLED      "true" turns the flow on at all; anything else is a plain 503.
 *  - STRIPE_SECRET_KEY_TEST     the test-mode key; without it the flow refuses rather than
 *                               falling back to the live key, which would take real money.
 *  - STRIPE_WEBHOOK_SECRET_TEST the test endpoint's signing secret.
 *
 * Credits are granted only from the signed webhook, never from the browser and never from the
 * return URL, and the ledger key is derived from the Stripe session id, so a retried delivery
 * cannot grant twice.
 */
import Stripe from "stripe";

import { CREDITS_PER_USD, creditsForUsd, findPack } from "@/lib/saas/credit-packs";

export const TOPUP_METADATA_KIND = "credit_topup";

export function creditsTopupEnabled(value = process.env.CREDITS_TOPUP_ENABLED) {
  return value === "true" && process.env.VERCEL_ENV !== "production";
}

function testKey() {
  const key = process.env.STRIPE_SECRET_KEY_TEST;
  return key && /^(?:sk|rk)_test_[^\s]+$/.test(key) ? key : null;
}

export function topupTestConfigured() {
  return Boolean(testKey()) && /^whsec_[^\s]+$/.test(process.env.STRIPE_WEBHOOK_SECRET_TEST ?? "");
}

/** The test-mode client. There is deliberately no fallback to the live key. */
export function getTopupStripe() {
  const key = testKey();
  if (!key) throw new Error("Stripe test credentials unavailable");
  return new Stripe(key, { timeout: 45_000, maxNetworkRetries: 2 });
}

/** Stable ledger key for one Stripe session, so a repeated webhook is a no-op. */
export function topupLedgerKey(sessionId: string) {
  return `stripe:topup:${sessionId}`;
}

export type TopupPlan = {
  packId: string;
  usd: number;
  credits: number;
  /** Stripe amount in the currency's smallest unit. */
  amount: number;
};

/** Resolves a pack id into what will be charged and what will be granted. */
export function planTopup(packId: unknown): TopupPlan | null {
  if (typeof packId !== "string") {
    return null;
  }
  const pack = findPack(packId);
  if (!pack) {
    return null;
  }
  const credits = creditsForUsd(pack.usd);
  if (credits <= 0) {
    return null;
  }
  return { packId: pack.id, usd: pack.usd, credits, amount: pack.usd * 100 };
}

/** The line item text a buyer sees on the Stripe page. */
export function topupDescription(plan: TopupPlan) {
  return `${plan.credits.toLocaleString("en-US")} ZOOKA Credits (${CREDITS_PER_USD} credits per USD)`;
}

export type GrantedTopup = {
  organizationId: string;
  credits: number;
  key: string;
  reference: string;
  packId: string | null;
  amountTotal: number | null;
  currency: string | null;
};

/**
 * Reads a completed checkout session into a grant, or null when the event is not a credit
 * purchase. Pure on purpose: the webhook route holds no business rules of its own.
 */
export function topupFromSession(session: {
  id?: string | null;
  payment_status?: string | null;
  mode?: string | null;
  livemode?: boolean;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  amount_total?: number | null;
  currency?: string | null;
}): GrantedTopup | null {
  const metadata = session.metadata ?? {};
  if (metadata.kind !== TOPUP_METADATA_KIND) {
    return null;
  }
  if (session.payment_status !== "paid" || session.mode !== "payment" || session.livemode !== false || !session.id) {
    return null;
  }
  const organizationId = metadata.organizationId?.trim();
  const plan = planTopup(metadata.pack);
  if (!organizationId || session.client_reference_id !== organizationId || metadata.testMode !== "true" ||
      !plan || metadata.credits !== String(plan.credits) ||
      session.amount_total !== plan.amount || session.currency !== "usd") {
    return null;
  }
  return {
    organizationId,
    credits: plan.credits,
    key: topupLedgerKey(session.id),
    reference: session.id,
    packId: metadata.pack ?? null,
    amountTotal: session.amount_total ?? null,
    currency: session.currency ?? null,
  };
}
