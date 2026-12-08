import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  billing: vi.fn(),
  detail: vi.fn(),
  entitlements: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: mocks.workspace }));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: mocks.billing,
  getWorkspaceUsageDetail: mocks.detail,
}));
vi.mock("@/lib/saas/entitlements", () => ({ getWorkspaceEntitlements: mocks.entitlements }));
vi.mock("@/lib/db/request-tenant", () => ({ withTenantPage: (page: unknown) => page }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/components/billing-event", () => ({ BillingEvent: () => null }));
vi.mock("@vercel/analytics", () => ({ track: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));

import BillingPage from "@/app/(chat)/workspace/billing/page";
import UsagePage from "@/app/(chat)/workspace/usage/page";

const organizationId = "workspace-one";
const periodEnd = new Date("2026-12-31T12:00:00Z");
const usage = { messages: 7, agentRuns: 2, webSearches: 1 };
const subscription = {
  plan: "pro",
  status: "active",
  externalCustomerId: "customer-fixture",
  externalSubscriptionId: "subscription-fixture",
  periodEnd,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.workspace.mockResolvedValue({
    user: { id: "user-one", type: "regular" },
    role: "owner",
    organizationId,
    workspace: { name: "Example team" },
  });
  mocks.billing.mockResolvedValue({ subscription, usage });
  mocks.entitlements.mockResolvedValue({ plan: "pro", grant: "subscription" });
  mocks.detail.mockResolvedValue({ breakdown: [], recent: [] });
});

async function billingHtml() {
  return renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({}) }));
}

function cardValue(html: string, label: string) {
  return html.match(new RegExp(`${label}</p><p[^>]*>([^<]*)</p>`))?.[1];
}

describe("workspace billing navigation", () => {
  it.each(["active", "trialing", "past_due"])("offers the existing portal instead of new checkout for %s subscriptions", async (status) => {
    mocks.billing.mockResolvedValue({ subscription: { ...subscription, status }, usage });
    const html = await billingHtml();
    expect(html).toContain("Manage subscription");
    expect(html).not.toContain('href="/pricing"');
  });

  it("keeps pricing available to an owner without a paid subscription", async () => {
    mocks.billing.mockResolvedValue({ subscription: null, usage });
    mocks.entitlements.mockResolvedValue({ plan: "free", grant: "none" });
    const html = await billingHtml();
    expect(html).toContain('href="/pricing"');
    expect(html).not.toContain("Manage subscription");
  });

  it("keeps billing actions unavailable to an ordinary member", async () => {
    mocks.workspace.mockResolvedValue({
      user: { id: "member-one", type: "regular" },
      role: "member",
      organizationId,
      workspace: { name: "Example team" },
    });
    const html = await billingHtml();
    expect(html).not.toContain('href="/pricing"');
    expect(html).not.toContain("Manage subscription");
  });

  it.each(["active", "past_due"])("offers support when a %s subscription lacks its billing account", async (status) => {
    mocks.billing.mockResolvedValue({
      subscription: { ...subscription, status, externalCustomerId: null },
      usage,
    });
    const html = await billingHtml();
    expect(html).not.toContain('href="/pricing"');
    expect(html).not.toContain("Manage subscription");
    expect(html).toContain('href="/support"');
  });
});

describe("effective plan and recorded subscription on usage", () => {
  it.each(["owner_testing", "launch_program"])("shows Business access for %s without inventing a paid subscription", async (grant) => {
    mocks.billing.mockResolvedValue({ subscription: null, usage });
    mocks.entitlements.mockResolvedValue({ plan: "business", grant });
    const html = renderToStaticMarkup(await UsagePage());
    expect(cardValue(html, "Current plan")).toBe("business");
    expect(cardValue(html, "Subscription status")).toBe("none");
    expect(cardValue(html, "Current period ends")).toBe("Not set");
    expect(mocks.entitlements).toHaveBeenCalledExactlyOnceWith(organizationId);
    expect(mocks.billing).toHaveBeenCalledWith(organizationId);
    expect(mocks.detail).toHaveBeenCalledWith(organizationId);
  });

  it("shows Free effective access while preserving an expired Pro record's status and date", async () => {
    const expiredEnd = new Date("2026-11-01T12:00:00Z");
    mocks.billing.mockResolvedValue({ subscription: { ...subscription, periodEnd: expiredEnd }, usage });
    mocks.entitlements.mockResolvedValue({ plan: "free", grant: "none" });
    const html = renderToStaticMarkup(await UsagePage());
    expect(cardValue(html, "Current plan")).toBe("free");
    expect(cardValue(html, "Subscription status")).toBe("active");
    expect(cardValue(html, "Current period ends")).toBe(
      new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }).format(expiredEnd)
    );
  });

  it("preserves the current paid plan and recorded usage", async () => {
    const html = renderToStaticMarkup(await UsagePage());
    expect(cardValue(html, "Current plan")).toBe("pro");
    expect(cardValue(html, "Subscription status")).toBe("active");
    expect(cardValue(html, "Chat messages")).toBe("7");
    expect(cardValue(html, "Agent runs")).toBe("2");
    expect(cardValue(html, "Web searches")).toBe("1");
  });

  it("retains the missing-workspace login gate before all billing reads", async () => {
    mocks.workspace.mockResolvedValue(null);
    await expect(UsagePage()).rejects.toThrow("redirect:/login");
    await expect(billingHtml()).rejects.toThrow("redirect:/login");
    expect(mocks.billing).not.toHaveBeenCalled();
    expect(mocks.entitlements).not.toHaveBeenCalled();
    expect(mocks.detail).not.toHaveBeenCalled();
  });
});
