import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/saas/stripe", () => ({ getStripe: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({ adminDb: vi.fn() }));

import {
  type AuditRow,
  classify,
  ownerKind,
  short,
} from "@/lib/admin/billing-audit";

const NOW = Date.UTC(2026, 11, 3);

function row(overrides: Partial<AuditRow>): AuditRow {
  return {
    subscriptionId: "sub-row-1",
    organizationId: "org-1",
    plan: "free",
    status: "active",
    periodEnd: null,
    customerId: null,
    stripeSubscriptionId: null,
    ownerEmail: "someone@example.com",
    ...overrides,
  };
}

describe("ownerKind", () => {
  it("separates guests, internal accounts, real users and orphans", () => {
    expect(ownerKind("guest-1712@guest-1712", [])).toBe("guest");
    expect(ownerKind("qa@zooka-ai.com", [])).toBe("internal");
    expect(ownerKind("owner+test@gmail.com", [])).toBe("internal");
    expect(ownerKind("owner@gmail.com", ["owner@gmail.com"])).toBe("internal");
    expect(ownerKind("Customer@Example.com", [])).toBe("real");
    expect(ownerKind(null, [])).toBe("none");
  });
});

describe("classify", () => {
  it("a free workspace without Stripe ids is expected, not a fault", () => {
    expect(classify(row({}), NOW)).toBe("free_without_stripe");
  });

  it("flags a paid plan with no Stripe subscription behind it", () => {
    expect(classify(row({ plan: "pro" }), NOW)).toBe("paid_without_stripe");
  });

  it("flags an active paid plan whose period has ended", () => {
    expect(
      classify(
        row({
          plan: "pro",
          stripeSubscriptionId: "sub_1",
          periodEnd: "2026-11-24T00:00:00.000Z",
        }),
        NOW
      )
    ).toBe("paid_expired_still_active");
  });

  it("a paid plan inside its period, or canceled, is ok", () => {
    expect(
      classify(
        row({
          plan: "pro",
          stripeSubscriptionId: "sub_1",
          periodEnd: "2026-12-24T00:00:00.000Z",
        }),
        NOW
      )
    ).toBe("ok");
    expect(
      classify(
        row({
          plan: "pro",
          status: "canceled",
          stripeSubscriptionId: "sub_1",
          periodEnd: "2026-11-24T00:00:00.000Z",
        }),
        NOW
      )
    ).toBe("ok");
  });
});

describe("short", () => {
  it("never prints a full id", () => {
    expect(short("cus_VUxm1TzMabcdefghijk")).toBe("cus_VUxm1TzM…");
    expect(short(null)).toBeNull();
  });
});
