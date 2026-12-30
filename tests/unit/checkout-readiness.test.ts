import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  secret: vi.fn(),
  billing: vi.fn(),
  retrieve: vi.fn(),
  create: vi.fn(),
  selectedWorkspace: vi.fn(),
}));

vi.mock("@/lib/saas/commercial-launch", () => ({
  publicCheckoutEnabled: () => true,
  launchDecision: () => ({ allowed: true, mode: "open" }),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: () => ({
    organizationId: "org-test",
    user: { type: "regular" },
  }),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/queries", () => ({ getWorkspaceBilling: mocks.billing }));
vi.mock("@/lib/affiliate", () => ({
  REFERRAL_COOKIE: "ref",
  normalizeCode: () => null,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => mocks.selectedWorkspace() }),
}));
vi.mock("@/lib/saas/stripe-setup", () => ({
  resolveWebhookSecret: mocks.secret,
}));
vi.mock("@/lib/saas/stripe", () => ({
  getStripe: () => ({
    subscriptions: { retrieve: mocks.retrieve },
    checkout: { sessions: { create: mocks.create } },
  }),
}));

import { POST } from "@/app/(chat)/api/billing/checkout/route";

const checkout = (displayedOrganizationId: string | null = "org-test") =>
  POST(
    new Request("https://example.test/api/billing/checkout", {
      method: "POST",
      body: JSON.stringify({
        plan: "pro",
        ...(displayedOrganizationId === null
          ? {}
          : { displayedOrganizationId }),
      }),
    })
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_stub");
  vi.stubEnv("STRIPE_PRICE_PRO", "price_stub");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.test");
  mocks.secret.mockResolvedValue("fixture");
  mocks.billing.mockResolvedValue({
    subscription: { externalSubscriptionId: "sub_test", status: "active" },
  });
  mocks.create.mockResolvedValue({ url: "https://checkout.stripe.com/test" });
});

test("production refuses a test credential and preview refuses a live credential", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  expect((await checkout()).status).toBe(503);
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_stub");
  expect((await checkout()).status).toBe(503);
  expect(mocks.create).not.toHaveBeenCalled();
});

test("missing webhook configuration blocks the creation of a payment session", async () => {
  mocks.secret.mockResolvedValue(null);
  expect((await checkout()).status).toBe(503);
  expect(mocks.create).not.toHaveBeenCalled();
});

test("provider errors do not permit duplicate subscriptions", async () => {
  mocks.retrieve.mockRejectedValue(new Error("provider unavailable"));
  expect((await checkout()).status).toBe(502);
  expect(mocks.create).not.toHaveBeenCalled();
});

test("confirmed stale subscription permits a new checkout", async () => {
  mocks.retrieve.mockRejectedValue({
    statusCode: 404,
    code: "resource_missing",
  });
  expect((await checkout()).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledOnce();
});

test.each(["other-org", null])(
  "refuses mismatched or missing displayed workspace before setup and checkout (%s)",
  async (displayedOrganizationId) => {
    const response = await checkout(displayedOrganizationId);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "workspace_selection_changed",
    });
    expect(mocks.secret).not.toHaveBeenCalled();
    expect(mocks.billing).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  }
);
test("refuses an expired explicit workspace before setup or checkout", async () => {
  mocks.selectedWorkspace.mockReturnValue({ value: "expired-org" });
  expect((await checkout()).status).toBe(409);
  expect(mocks.secret).not.toHaveBeenCalled();
  expect(mocks.billing).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
