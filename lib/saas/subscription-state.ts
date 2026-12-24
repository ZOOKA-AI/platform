/**
 * Whether a subscription row still grants paid features, and when to ask Stripe instead.
 *
 * The row is a cache of Stripe's state, and the cache can be stale: no live webhook was
 * configured until the setup on /admin/billing (#430), so renewals before that never
 * reached us. A row can therefore say "active" with a `periodEnd` in the past
 * while the customer is genuinely paying (a 19 USD invoice was paid in the last thirty
 * days). Dropping someone to free because of that date alone punishes a paying
 * customer for our own missing webhook.
 *
 * So the date is not the verdict. A row whose period has ended is flagged
 * `needsReconcile`, the caller asks Stripe for the live subscription, and the answer
 * decides. When Stripe cannot answer, a short grace window keeps the workspace working
 * instead of cutting it off on an unanswered question.
 */

/** Statuses that still grant paid entitlements. `past_due` is excluded on purpose. */
export const ENTITLED_STATUSES = ["active", "trialing"] as const;

/** Days past `periodEnd` that still count as entitled while Stripe is unreconciled. */
export const SUBSCRIPTION_GRACE_DAYS = 3;

/** How long the entitlement read waits for Stripe before falling back to the row. */
export const STRIPE_READ_TIMEOUT_MS = 2500;

export interface SubscriptionSnapshot {
  plan: string;
  status: string;
  periodEnd: Date | string | null;
  externalSubscriptionId?: string | null;
}

/** The part of a Stripe subscription that decides entitlement. */
export type StripeSubscriptionState = {
  status: string;
  currentPeriodEnd: Date | string | null;
} | null;

export interface EntitlementDecision {
  entitled: boolean;
  reason:
    | "current"
    | "grace"
    | "stripe_active"
    | "expired"
    | "status"
    | "missing";
  /**
   * The row's own period has ended, so its status is not evidence on its own.
   * The caller should reconcile with Stripe before trusting the answer.
   */
  needsReconcile: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toTime(value: Date | string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function statusEntitles(status: string | null | undefined): boolean {
  return !!status && (ENTITLED_STATUSES as readonly string[]).includes(status);
}

/**
 * Pure decision, so both the entitlement read and the tests use one rule.
 *
 * - A row with no period end is trusted as it stands.
 * - A period end in the future is current.
 * - A period end in the past asks for reconciliation; a Stripe subscription that is
 *   still active with a future period wins over the stale row, then a grace window
 *   applies, and only after that does the workspace fall to free.
 */
export function decideSubscriptionEntitlement({
  subscription,
  now = new Date(),
  graceDays = SUBSCRIPTION_GRACE_DAYS,
  stripeState = null,
}: {
  subscription: SubscriptionSnapshot | null | undefined;
  now?: Date;
  graceDays?: number;
  stripeState?: StripeSubscriptionState;
}): EntitlementDecision {
  if (!subscription || subscription.plan === "free") {
    return { entitled: false, reason: "missing", needsReconcile: false };
  }
  if (!statusEntitles(subscription.status)) {
    return { entitled: false, reason: "status", needsReconcile: false };
  }

  const periodEnd = toTime(subscription.periodEnd);
  const nowTime = now.getTime();
  if (periodEnd === null || periodEnd > nowTime) {
    return { entitled: true, reason: "current", needsReconcile: false };
  }

  // The row's period has ended. Stripe's live answer comes first.
  const stripeEnd = toTime(stripeState?.currentPeriodEnd);
  if (
    statusEntitles(stripeState?.status) &&
    stripeEnd !== null &&
    stripeEnd > nowTime
  ) {
    return { entitled: true, reason: "stripe_active", needsReconcile: true };
  }

  if (nowTime <= periodEnd + Math.max(0, graceDays) * DAY_MS) {
    return { entitled: true, reason: "grace", needsReconcile: true };
  }

  return { entitled: false, reason: "expired", needsReconcile: true };
}

/**
 * Stripe's live view of one subscription, bounded in time and never throwing: a slow
 * or unreachable Stripe must not turn a page render into an error, and it must not
 * silently downgrade anyone either. `null` means "no answer", which the decision
 * treats as the row's own state plus the grace window.
 */
const STATE_CACHE_MS = 10 * 60 * 1000;
const stateCache = new Map<
  string,
  { at: number; value: StripeSubscriptionState }
>();

/** Test hook: forget cached Stripe answers. */
export function clearStripeStateCache() {
  stateCache.clear();
}

export async function readStripeSubscriptionState(
  externalSubscriptionId: string | null | undefined,
  timeoutMs = STRIPE_READ_TIMEOUT_MS
): Promise<StripeSubscriptionState> {
  if (!externalSubscriptionId) {
    return null;
  }
  // Entitlements are read on every request; one answer per subscription per ten minutes is
  // enough, and only real answers are kept (a timeout or error is asked again next time).
  const hit = stateCache.get(externalSubscriptionId);
  if (hit && Date.now() - hit.at < STATE_CACHE_MS) {
    return hit.value;
  }
  const value = await readStripeSubscriptionStateUncached(
    externalSubscriptionId,
    timeoutMs
  );
  if (value) {
    stateCache.set(externalSubscriptionId, { at: Date.now(), value });
  }
  return value;
}

async function readStripeSubscriptionStateUncached(
  externalSubscriptionId: string,
  timeoutMs: number
): Promise<StripeSubscriptionState> {
  try {
    const { getStripe } = await import("@/lib/saas/stripe");
    const stripe = getStripe();
    const read = stripe.subscriptions.retrieve(externalSubscriptionId);
    const subscription = await Promise.race([
      read,
      new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), timeoutMs)
      ),
    ]);
    if (!subscription) {
      read.catch(() => undefined);
      return null;
    }
    // Since Stripe API 2025-03-31 the period lives on the subscription items, not on the
    // subscription (stripe-node 23 here). Reading only the old field returned null for every
    // subscription and would have dropped paying customers to free once the grace ran out.
    const shape = subscription as unknown as {
      current_period_end?: number;
      items?: { data?: Array<{ current_period_end?: number }> };
    };
    const itemEnds = (shape.items?.data ?? [])
      .map((item) => item.current_period_end)
      .filter((value): value is number => typeof value === "number");
    const periodEndSeconds =
      shape.current_period_end ??
      (itemEnds.length > 0 ? Math.max(...itemEnds) : undefined);
    return {
      status: subscription.status,
      currentPeriodEnd: periodEndSeconds
        ? new Date(periodEndSeconds * 1000)
        : null,
    };
  } catch {
    return null;
  }
}
