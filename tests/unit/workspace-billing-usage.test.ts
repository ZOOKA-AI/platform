import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  billing: vi.fn(),
  detail: vi.fn(),
  entitlements: vi.fn(),
  lang: vi.fn(),
  billingEvent: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.workspace,
}));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: mocks.billing,
  getWorkspaceUsageDetail: mocks.detail,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withTenantPage: (page: unknown) => page,
}));
vi.mock("@/lib/i18n", () => ({ getLang: mocks.lang }));
vi.mock("@/components/billing-event", () => ({
  BillingEvent: mocks.billingEvent,
}));
vi.mock("@vercel/analytics", () => ({ track: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));

import UsageSettingsPage from "@/app/(chat)/settings/usage/page";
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
  mocks.lang.mockResolvedValue("en");
  mocks.billingEvent.mockReturnValue(null);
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

async function billingHtml(params: { success?: string } = {}) {
  return renderToStaticMarkup(
    await BillingPage({ searchParams: Promise.resolve(params) })
  );
}

function cardValue(html: string, label: string) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return html.match(new RegExp(`${escapedLabel}</p><p[^>]*>([^<]*)</p>`))?.[1];
}

describe("workspace billing navigation", () => {
  it.each(["active", "trialing", "past_due"])(
    "offers the existing portal instead of new checkout for %s subscriptions",
    async (status) => {
      mocks.billing.mockResolvedValue({
        subscription: { ...subscription, status },
        usage,
      });
      const html = await billingHtml();
      expect(html).toContain("Manage subscription");
      expect(html).not.toContain('href="/pricing"');
    }
  );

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

  it.each(["active", "past_due"])(
    "offers support when a %s subscription lacks its billing account",
    async (status) => {
      mocks.billing.mockResolvedValue({
        subscription: { ...subscription, status, externalCustomerId: null },
        usage,
      });
      const html = await billingHtml();
      expect(html).not.toContain('href="/pricing"');
      expect(html).not.toContain("Manage subscription");
      expect(html).toContain('href="/support"');
    }
  );
});

describe("truthful billing presentation", () => {
  it.each(["en", "ar"] as const)(
    "keeps canceled billing separate from owner access in %s on every usage screen",
    async (lang) => {
      mocks.lang.mockResolvedValue(lang);
      mocks.billing.mockResolvedValue({
        subscription: {
          ...subscription,
          status: "canceled",
          periodEnd: new Date("2026-12-27T20:20:00Z"),
        },
        usage,
      });
      mocks.entitlements.mockResolvedValue({
        plan: "business",
        grant: "owner_testing",
        isPaid: true,
      });
      const pages = [
        await billingHtml(),
        renderToStaticMarkup(await UsagePage()),
        renderToStaticMarkup(await UsageSettingsPage()),
      ];
      for (const html of pages) {
        expect(html).toContain(
          lang === "ar" ? "وصول المالك للاختبار" : "owner testing access"
        );
        expect(html).toContain(
          lang === "ar"
            ? "لا يوجد اشتراك مدفوع نشط في السجل"
            : "No active paid subscription is recorded"
        );
        expect(html).toContain(lang === "ar" ? "ملغى" : "Canceled");
        expect(html).not.toContain("Renews");
        expect(html).not.toContain("يتم التجديد");
      }
    }
  );

  it.each(["en", "ar"] as const)(
    "uses the same Dubai subscription date in billing and usage in %s",
    async (lang) => {
      mocks.lang.mockResolvedValue(lang);
      const midnightInDubai = new Date("2026-12-27T20:20:00Z");
      mocks.billing.mockResolvedValue({
        subscription: { ...subscription, periodEnd: midnightInDubai },
        usage,
      });
      const expectedDate = new Intl.DateTimeFormat(
        lang === "ar" ? "ar-AE" : "en-GB",
        {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Dubai",
        }
      ).format(midnightInDubai);
      expect(await billingHtml()).toContain(expectedDate);
      expect(renderToStaticMarkup(await UsagePage())).toContain(expectedDate);
    }
  );

  it.each(["en", "ar"] as const)(
    "does not invent a subscription or successful payment from a return query in %s",
    async (lang) => {
      mocks.lang.mockResolvedValue(lang);
      mocks.billing.mockResolvedValue({ subscription: null, usage });
      mocks.entitlements.mockResolvedValue({
        plan: "free",
        grant: "none",
        isPaid: false,
      });
      const html = await billingHtml({ success: "1" });
      expect(html).not.toContain("Checkout completed");
      expect(html).not.toContain("اكتملت عملية الدفع");
      expect(html).not.toContain("border-green-600");
      expect(html).toContain(
        lang === "ar" ? "تأكيد Stripe" : "Stripe confirms"
      );
      expect(html).toContain(
        lang === "ar" ? "لا يوجد اشتراك" : "No subscription"
      );
      expect(mocks.billingEvent).not.toHaveBeenCalled();
    }
  );

  it("retains a recorded Pro subscription while explaining Business launch access", async () => {
    mocks.entitlements.mockResolvedValue({
      plan: "business",
      grant: "launch_program",
      isPaid: true,
    });
    for (const html of [
      await billingHtml(),
      renderToStaticMarkup(await UsagePage()),
      renderToStaticMarkup(await UsageSettingsPage()),
    ]) {
      expect(html).toContain("launch program");
      expect(html).toContain("Recorded subscription plan: Pro — Active");
    }
  });

  it.each(["ar", "en"] as const)(
    "describes a recorded Pro trial without claiming payment in %s on every usage screen",
    async (lang) => {
      mocks.lang.mockResolvedValue(lang);
      mocks.billing.mockResolvedValue({
        subscription: { ...subscription, status: "trialing" },
        usage,
      });
      mocks.entitlements.mockResolvedValue({
        plan: "business",
        grant: "owner_testing",
        isPaid: true,
      });
      for (const html of [
        await billingHtml(),
        renderToStaticMarkup(await UsagePage()),
        renderToStaticMarkup(await UsageSettingsPage()),
      ]) {
        expect(html).toContain(
          lang === "ar"
            ? "باقة الاشتراك المسجّلة: الاحترافية — تجريبي"
            : "Recorded subscription plan: Pro — Trial"
        );
        expect(html).not.toContain("الاشتراك المدفوع المسجّل:");
        expect(html).not.toContain("Paid subscription on record:");
        expect(html).not.toContain("No active paid subscription is recorded");
        expect(html).not.toContain("لا يوجد اشتراك مدفوع نشط في السجل");
      }
    }
  );

  it("keeps the quota month in UTC and preserves the measured counts and remaining allowance", async () => {
    mocks.entitlements.mockResolvedValue({
      plan: "pro",
      grant: "subscription",
      isPaid: true,
    });
    const html = renderToStaticMarkup(await UsageSettingsPage());
    expect(html).toContain("Counters reset on the first of each month, UTC.");
    expect(html).toContain("7 / 10,000");
    expect(html).toContain("9,993 left");
    expect(html).toContain("2 / 500");
    expect(html).toContain("498 left");
    expect(html).toContain("1 / 1,000");
    expect(html).toContain("999 left");
  });
});

describe("effective plan and recorded subscription on usage", () => {
  it.each(["owner_testing", "launch_program"])(
    "shows Business access for %s without inventing a paid subscription",
    async (grant) => {
      mocks.billing.mockResolvedValue({ subscription: null, usage });
      mocks.entitlements.mockResolvedValue({ plan: "business", grant });
      const html = renderToStaticMarkup(await UsagePage());
      expect(cardValue(html, "Current access")).toBe("Business");
      expect(cardValue(html, "Recorded subscription status")).toBe(
        "No subscription"
      );
      expect(cardValue(html, "Recorded period ends (Dubai time)")).toBe(
        "Not set"
      );
      expect(mocks.entitlements).toHaveBeenCalledExactlyOnceWith(
        organizationId
      );
      expect(mocks.billing).toHaveBeenCalledWith(organizationId);
      expect(mocks.detail).toHaveBeenCalledWith(organizationId);
    }
  );

  it("shows Free effective access while preserving an expired Pro record's status and date", async () => {
    const expiredEnd = new Date("2026-11-01T12:00:00Z");
    mocks.billing.mockResolvedValue({
      subscription: { ...subscription, periodEnd: expiredEnd },
      usage,
    });
    mocks.entitlements.mockResolvedValue({ plan: "free", grant: "none" });
    const html = renderToStaticMarkup(await UsagePage());
    expect(cardValue(html, "Current access")).toBe("Free");
    expect(cardValue(html, "Recorded subscription status")).toBe("Active");
    expect(cardValue(html, "Recorded period ends (Dubai time)")).toBe(
      new Intl.DateTimeFormat("en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Dubai",
      }).format(expiredEnd)
    );
  });

  it("preserves the current paid plan and recorded usage", async () => {
    const html = renderToStaticMarkup(await UsagePage());
    expect(cardValue(html, "Current access")).toBe("Pro");
    expect(cardValue(html, "Recorded subscription status")).toBe("Active");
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
