import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * Defect: "Manage subscription" answered 502 "Unable to open subscription management"
 * for a workspace whose subscription row points at a customer that is not in the live
 * Stripe account (seeded rows, a test-mode id). That is a data fact to explain, not a
 * server failure, and it must never touch the subscription row.
 */

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  billing: vi.fn(),
  portalCreate: vi.fn(),
  capture: vi.fn(),
  sync: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: mocks.capture }));
vi.mock("@/lib/auth/workspace", () => ({ requireWorkspaceRole: mocks.auth }));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: mocks.billing,
  syncWorkspaceSubscription: mocks.sync,
}));
vi.mock("@/lib/saas/stripe", () => ({
  getStripe: () => ({
    billingPortal: { sessions: { create: mocks.portalCreate } },
  }),
}));

import { POST } from "@/app/(chat)/api/billing/portal/route";

const context = {
  organizationId: "org_one",
  user: { id: "user_one", type: "regular" },
};

function request() {
  return new Request("https://zooka-ai.com/api/billing/portal", {
    method: "POST",
    headers: { origin: "https://zooka-ai.com" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue(context);
  process.env.NEXT_PUBLIC_APP_URL = "https://zooka-ai.com";
  // The route refuses before reaching the portal when no key is configured; CI has none.
  process.env.STRIPE_SECRET_KEY = "unit-test-placeholder";
});

describe("POST /api/billing/portal", () => {
  test("a customer Stripe does not know answers 409 stripe_customer_missing with the plans", async () => {
    mocks.billing.mockResolvedValue({
      subscription: { externalCustomerId: "cus_VUxm1TzM" },
      usage: {},
    });
    mocks.portalCreate.mockRejectedValue(
      Object.assign(new Error("No such customer: 'cus_VUxm1TzM'"), {
        code: "resource_missing",
        type: "StripeInvalidRequestError",
      })
    );

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toBe("stripe_customer_missing");
    expect(body.pricingUrl).toBe("/pricing");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    // The row is read, never rewritten, on this path.
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  test("a workspace with no Stripe customer at all gets the same clear answer", async () => {
    mocks.billing.mockResolvedValue({
      subscription: { externalCustomerId: null },
      usage: {},
    });

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toBe("stripe_customer_missing");
    expect(mocks.portalCreate).not.toHaveBeenCalled();
  });

  test("a real Stripe outage is still a 502, not a missing customer", async () => {
    mocks.billing.mockResolvedValue({
      subscription: { externalCustomerId: "cus_live" },
      usage: {},
    });
    mocks.portalCreate.mockRejectedValue(
      Object.assign(new Error("Stripe is temporarily unavailable"), {
        code: "api_error",
      })
    );

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.error).toBe("Unable to open subscription management");
  });

  test("a working portal still returns its url", async () => {
    mocks.billing.mockResolvedValue({
      subscription: { externalCustomerId: "cus_live" },
      usage: {},
    });
    mocks.portalCreate.mockResolvedValue({
      url: "https://billing.stripe.com/session",
    });

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.url).toBe("https://billing.stripe.com/session");
  });
});
