import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * Defect: a workspace stayed on Pro after `periodEnd` had passed, because the read
 * trusted `status: active` alone. The opposite mistake is worse: no live renewal webhook
 * was configured before the /admin/billing setup, so a paying customer's row can also
 * carry a past `periodEnd`. These tests pin the rule that replaced the bare status check.
 */

const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(),
  billing: vi.fn(),
  ownerId: vi.fn(),
  ownerEmail: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: mocks.billing,
  getWorkspaceOwnerId: mocks.ownerId,
  getUserEmailById: mocks.ownerEmail,
}));
vi.mock("@/lib/saas/stripe", () => ({
  getStripe: () => ({ subscriptions: { retrieve: mocks.retrieve } }),
}));
vi.mock("@/lib/billing/owner-testing", () => ({
  isOwnerTestingEmail: () => false,
  ownerTestingEmails: () => new Set<string>(),
}));
vi.mock("@/lib/billing/launch-program", () => ({
  hasLaunchSlot: async () => false,
  isLaunchProgramOpen: () => false,
}));

import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import {
  clearStripeStateCache,
  decideSubscriptionEntitlement,
  SUBSCRIPTION_GRACE_DAYS,
} from "@/lib/saas/subscription-state";

const NOW = new Date("2026-12-03T00:30:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

function billingWith(
  overrides: Partial<{
    plan: string;
    status: string;
    periodEnd: Date | null;
    externalSubscriptionId: string | null;
  }>
) {
  return {
    subscription: {
      id: "sub_row",
      organizationId: "org_one",
      plan: "pro",
      status: "active",
      externalCustomerId: "cus_one",
      externalSubscriptionId: "sub_stripe_one",
      periodEnd: daysAgo(9),
      ...overrides,
    },
    usage: { messages: 0, agentRuns: 0, webSearches: 0 },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("decideSubscriptionEntitlement", () => {
  test("a period still running is entitled without asking Stripe", () => {
    const decision = decideSubscriptionEntitlement({
      subscription: {
        plan: "pro",
        status: "active",
        periodEnd: new Date(NOW.getTime() + DAY),
      },
      now: NOW,
    });
    expect(decision).toEqual({
      entitled: true,
      reason: "current",
      needsReconcile: false,
    });
  });

  test("a period that ended inside the grace window stays entitled and asks for reconciliation", () => {
    const decision = decideSubscriptionEntitlement({
      subscription: { plan: "pro", status: "active", periodEnd: daysAgo(2) },
      now: NOW,
    });
    expect(decision).toEqual({
      entitled: true,
      reason: "grace",
      needsReconcile: true,
    });
  });

  test("a period that ended past the grace window is not entitled", () => {
    const decision = decideSubscriptionEntitlement({
      subscription: {
        plan: "pro",
        status: "active",
        periodEnd: daysAgo(SUBSCRIPTION_GRACE_DAYS + 1),
      },
      now: NOW,
    });
    expect(decision.entitled).toBe(false);
    expect(decision.reason).toBe("expired");
    expect(decision.needsReconcile).toBe(true);
  });

  test("Stripe saying active with a future period beats a stale row", () => {
    const decision = decideSubscriptionEntitlement({
      subscription: {
        plan: "pro",
        status: "active",
        periodEnd: daysAgo(20),
      },
      now: NOW,
      stripeState: {
        status: "active",
        currentPeriodEnd: new Date(NOW.getTime() + 9 * DAY),
      },
    });
    expect(decision).toEqual({
      entitled: true,
      reason: "stripe_active",
      needsReconcile: true,
    });
  });

  test("Stripe saying canceled does not rescue an expired row", () => {
    const decision = decideSubscriptionEntitlement({
      subscription: {
        plan: "pro",
        status: "active",
        periodEnd: daysAgo(20),
      },
      now: NOW,
      stripeState: { status: "canceled", currentPeriodEnd: daysAgo(19) },
    });
    expect(decision.entitled).toBe(false);
  });

  test("past_due and free never grant paid features", () => {
    expect(
      decideSubscriptionEntitlement({
        subscription: { plan: "pro", status: "past_due", periodEnd: null },
        now: NOW,
      }).entitled
    ).toBe(false);
    expect(
      decideSubscriptionEntitlement({
        subscription: { plan: "free", status: "active", periodEnd: null },
        now: NOW,
      }).entitled
    ).toBe(false);
  });
});

describe("getWorkspaceEntitlements reconciliation", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    clearStripeStateCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("Stripe's current API puts the period on the items: a paying customer still keeps Pro", async () => {
    mocks.billing.mockResolvedValue(billingWith({ periodEnd: daysAgo(9) }));
    mocks.retrieve.mockResolvedValue({
      status: "active",
      items: {
        data: [
          { current_period_end: Math.floor((NOW.getTime() + 20 * DAY) / 1000) },
        ],
      },
    });

    const entitlements = await getWorkspaceEntitlements("org_one");

    expect(entitlements.plan).toBe("pro");
    expect(entitlements.isPaid).toBe(true);
  });

  test("one Stripe answer per subscription is reused instead of a call on every request", async () => {
    mocks.billing.mockResolvedValue(billingWith({ periodEnd: daysAgo(9) }));
    mocks.retrieve.mockResolvedValue({
      status: "active",
      items: {
        data: [
          { current_period_end: Math.floor((NOW.getTime() + 20 * DAY) / 1000) },
        ],
      },
    });

    await getWorkspaceEntitlements("org_one");
    await getWorkspaceEntitlements("org_one");

    expect(mocks.retrieve).toHaveBeenCalledTimes(1);
  });

  test("a paying customer whose row has a past periodEnd keeps Pro because Stripe says active", async () => {
    mocks.billing.mockResolvedValue(billingWith({ periodEnd: daysAgo(9) }));
    mocks.retrieve.mockResolvedValue({
      status: "active",
      current_period_end: Math.floor((NOW.getTime() + 20 * DAY) / 1000),
    });

    const entitlements = await getWorkspaceEntitlements("org_one");

    expect(mocks.retrieve).toHaveBeenCalledWith("sub_stripe_one");
    expect(entitlements.plan).toBe("pro");
    expect(entitlements.isPaid).toBe(true);
    expect(entitlements.canUseAgentMode).toBe(true);
  });

  test("an expired row falls to free once Stripe confirms it is no longer active", async () => {
    mocks.billing.mockResolvedValue(billingWith({ periodEnd: daysAgo(40) }));
    mocks.retrieve.mockResolvedValue({
      status: "canceled",
      current_period_end: Math.floor(daysAgo(39).getTime() / 1000),
    });

    const entitlements = await getWorkspaceEntitlements("org_one");

    expect(entitlements.plan).toBe("free");
    expect(entitlements.isPaid).toBe(false);
    expect(entitlements.canUseAgentMode).toBe(false);
  });

  test("when Stripe cannot answer, the grace window decides instead of a blind downgrade", async () => {
    mocks.billing.mockResolvedValue(billingWith({ periodEnd: daysAgo(1) }));
    mocks.retrieve.mockRejectedValue(
      Object.assign(new Error("No such subscription"), {
        code: "resource_missing",
      })
    );

    const entitlements = await getWorkspaceEntitlements("org_one");

    expect(entitlements.plan).toBe("pro");
    expect(entitlements.isPaid).toBe(true);
  });

  test("a row with no Stripe subscription id is never sent to Stripe", async () => {
    mocks.billing.mockResolvedValue(
      billingWith({ periodEnd: daysAgo(1), externalSubscriptionId: null })
    );

    const entitlements = await getWorkspaceEntitlements("org_one");

    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(entitlements.plan).toBe("pro");
  });

  test("a current row does not spend a Stripe call", async () => {
    mocks.billing.mockResolvedValue(
      billingWith({ periodEnd: new Date(NOW.getTime() + 5 * DAY) })
    );

    const entitlements = await getWorkspaceEntitlements("org_one");

    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(entitlements.plan).toBe("pro");
  });
});
