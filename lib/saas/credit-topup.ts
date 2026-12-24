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
 * Credits are granted only on Stripe's word, never on the browser's. Two server-side paths carry
 * that word: the signed webhook, and the return page, which re-reads the session from Stripe with
 * the secret test key (the browser supplies only the session id, and the session must belong to the
 * signed-in workspace). Both derive the ledger key from the session id, so whichever arrives second,
 * and every retry, is a no-op.
 */
import Stripe from "stripe";

import {
  CREDITS_PER_USD,
  creditsForUsd,
  findPack,
} from "@/lib/saas/credit-packs";

export const TOPUP_METADATA_KIND = "credit_topup";

export function creditsTopupEnabled(value = process.env.CREDITS_TOPUP_ENABLED) {
  return value === "true" && process.env.VERCEL_ENV !== "production";
}

function testKey() {
  // Pasted dashboard values often carry a trailing newline or space; the key itself never does.
  const key = process.env.STRIPE_SECRET_KEY_TEST?.trim();
  return key && /^(?:sk|rk)_test_[^\s]+$/.test(key) ? key : null;
}

function webhookSecret() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET_TEST?.trim();
  return secret && /^whsec_[^\s]+$/.test(secret) ? secret : null;
}

export function topupTestConfigured() {
  return Boolean(testKey()) && Boolean(webhookSecret());
}

/** Names the configuration problem without exposing any part of a secret beyond its public prefix. */
export function topupConfigProblem(): string | null {
  const key = process.env.STRIPE_SECRET_KEY_TEST?.trim() ?? "";
  if (!testKey()) {
    const prefix =
      /^(sk_test|rk_test|sk_live|rk_live|pk_test|pk_live|whsec)_/.exec(
        key
      )?.[1];
    return `test_key_${prefix ?? (key ? "unrecognized" : "missing")}`;
  }
  if (!webhookSecret()) {
    return (process.env.STRIPE_WEBHOOK_SECRET_TEST ?? "").trim()
      ? "webhook_secret_unrecognized"
      : "webhook_secret_missing";
  }
  return null;
}

/** The test-mode client. There is deliberately no fallback to the live key. */
export function getTopupStripe() {
  const key = testKey();
  if (!key) {
    throw new Error("Stripe test credentials unavailable");
  }
  return new Stripe(key, { timeout: 45_000, maxNetworkRetries: 2 });
}

/** Stable ledger key for one Stripe session, so a repeated webhook is a no-op. */
export function topupLedgerKey(sessionId: string) {
  return `stripe:topup:${sessionId}`;
}

export interface TopupPlan {
  packId: string;
  usd: number;
  credits: number;
  /** Stripe amount in the currency's smallest unit. */
  amount: number;
}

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

export interface GrantedTopup {
  organizationId: string;
  credits: number;
  key: string;
  reference: string;
  packId: string | null;
  amountTotal: number | null;
  currency: string | null;
}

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
  /** Present when Adaptive Pricing let the buyer pay in a local currency (e.g. AED). */
  currency_conversion?: {
    amount_total?: number | null;
    source_currency?: string | null;
  } | null;
}): GrantedTopup | null {
  const metadata = session.metadata ?? {};
  if (metadata.kind !== TOPUP_METADATA_KIND) {
    return null;
  }
  if (
    session.payment_status !== "paid" ||
    session.mode !== "payment" ||
    session.livemode !== false ||
    !session.id
  ) {
    return null;
  }
  const organizationId = metadata.organizationId?.trim();
  const plan = planTopup(metadata.pack);
  if (
    !organizationId ||
    session.client_reference_id !== organizationId ||
    metadata.testMode !== "true" ||
    !plan ||
    metadata.credits !== String(plan.credits) ||
    !paidPlanAmount(session, plan.amount)
  ) {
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

/**
 * The pack is priced in USD. A buyer who paid in USD shows it directly; a buyer who paid in a
 * local currency through Adaptive Pricing shows the USD source amount in currency_conversion.
 */
function paidPlanAmount(
  session: {
    amount_total?: number | null;
    currency?: string | null;
    currency_conversion?: {
      amount_total?: number | null;
      source_currency?: string | null;
    } | null;
  },
  amount: number
) {
  if (session.currency === "usd") {
    return session.amount_total === amount;
  }
  const conversion = session.currency_conversion;
  return (
    conversion?.source_currency === "usd" && conversion.amount_total === amount
  );
}

const TEST_SESSION_ID = /^cs_test_[A-Za-z0-9]{10,200}$/;

export type TopupSettlement =
  | { status: "granted" | "duplicate"; credits: number; balance: number }
  | { status: "pending" | "invalid" | "unavailable" };

/**
 * Settles a test top-up from the return page by asking Stripe, not the browser. The session must
 * be a paid test-mode credit purchase for this exact workspace; anything else grants nothing.
 */
export async function settleTopupSession(
  input: { sessionId: unknown; organizationId: string },
  deps: {
    retrieve?: (id: string) => Promise<Parameters<typeof topupFromSession>[0]>;
    grant?: (
      grant: GrantedTopup
    ) => Promise<{ ok: boolean; balance: number; duplicate?: boolean }>;
  } = {}
): Promise<TopupSettlement> {
  if (
    typeof input.sessionId !== "string" ||
    !TEST_SESSION_ID.test(input.sessionId)
  ) {
    return { status: "invalid" };
  }
  let session: Parameters<typeof topupFromSession>[0];
  try {
    session = deps.retrieve
      ? await deps.retrieve(input.sessionId)
      : ((await getTopupStripe().checkout.sessions.retrieve(
          input.sessionId
        )) as Parameters<typeof topupFromSession>[0]);
  } catch (error) {
    const code =
      (error as { code?: unknown; type?: unknown })?.code ??
      (error as { type?: unknown })?.type ??
      "unknown";
    console.info(
      JSON.stringify({
        msg: "credits.topup.settle",
        reason: "retrieve_failed",
        code: String(code).slice(0, 60),
      })
    );
    return { status: "unavailable" };
  }
  if (session.id !== input.sessionId) {
    return { status: "invalid" };
  }
  if (session.payment_status !== "paid") {
    console.info(
      JSON.stringify({
        msg: "credits.topup.settle",
        reason: "not_paid",
        paymentStatus: session.payment_status ?? null,
      })
    );
    return { status: "pending" };
  }
  const grant = topupFromSession(session);
  if (
    !grant ||
    grant.organizationId.toLowerCase() !== input.organizationId.toLowerCase()
  ) {
    console.info(
      JSON.stringify({
        msg: "credits.topup.settle",
        reason: grant ? "workspace_mismatch" : "not_a_matching_topup",
        currency: session.currency ?? null,
        conversionSource: session.currency_conversion?.source_currency ?? null,
      })
    );
    return { status: "invalid" };
  }
  const grantFn =
    deps.grant ??
    (async (g: GrantedTopup) => {
      const { grantCredits } = await import("@/lib/saas/credits");
      return grantCredits({
        organizationId: g.organizationId,
        credits: g.credits,
        key: g.key,
        reference: g.reference,
        metadata: {
          pack: g.packId,
          amount: g.amountTotal,
          currency: g.currency,
          mode: "test",
          via: "return",
        },
      });
    });
  const result = await grantFn(grant).catch(() => null);
  if (!result?.ok) {
    return { status: "unavailable" };
  }
  return {
    status: result.duplicate ? "duplicate" : "granted",
    credits: grant.credits,
    balance: result.balance,
  };
}
