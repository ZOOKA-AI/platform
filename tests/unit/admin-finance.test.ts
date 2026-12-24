import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/saas/stripe", () => ({ getStripe: vi.fn() }));

import {
  percentChange,
  readHostingCost,
  readRevenue,
  sumFocusRecords,
  summarizeInvoices,
} from "@/lib/admin/finance";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 2, 12);
const at = (daysAgo: number) => Math.floor((NOW - daysAgo * DAY) / 1000);

describe("summarizeInvoices", () => {
  it("splits paid invoices into the current and previous window, in major units", () => {
    const result = summarizeInvoices(
      [
        { amount_paid: 1900, currency: "usd", created: at(1) },
        { amount_paid: 4900, currency: "usd", created: at(29) },
        { amount_paid: 1900, currency: "usd", created: at(31) },
        { amount_paid: 1900, currency: "usd", created: at(61) },
      ],
      NOW,
      30
    );
    expect(result).toEqual({
      currency: "usd",
      current: 68,
      previous: 19,
      count: 2,
    });
  });

  it("keeps to the main currency instead of adding different currencies together", () => {
    const result = summarizeInvoices(
      [
        { amount_paid: 1900, currency: "usd", created: at(1) },
        { amount_paid: 1900, currency: "usd", created: at(2) },
        { amount_paid: 7000, currency: "aed", created: at(3) },
      ],
      NOW,
      30
    );
    expect(result.currency).toBe("usd");
    expect(result.current).toBe(38);
  });

  it("reports no currency when there are no invoices", () => {
    expect(summarizeInvoices([], NOW, 30)).toEqual({
      currency: null,
      current: 0,
      previous: 0,
      count: 0,
    });
  });
});

describe("sumFocusRecords", () => {
  it("sums BilledCost across JSONL records and skips lines that are not records", () => {
    const body = [
      JSON.stringify({ BilledCost: 0.6667, BillingCurrency: "USD" }),
      "",
      "not json",
      JSON.stringify({ billedCost: 0.55 }),
      JSON.stringify({ BilledCost: "oops" }),
    ].join("\n");
    expect(sumFocusRecords(body)).toEqual({
      total: 1.22,
      currency: "USD",
      records: 2,
    });
  });
});

describe("percentChange", () => {
  it("is null from zero to something, and zero when both are zero", () => {
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(150, 100)).toBe(50);
  });
});

describe("missing credentials", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("revenue is not_connected without a Stripe key, never zero", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const block = await readRevenue(NOW);
    expect(block.state).toBe("not_connected");
    expect(block.current).toBeUndefined();
  });

  it("hosting cost is not_connected without a Vercel token, never zero", async () => {
    vi.stubEnv("VERCEL_TOKEN", "");
    const block = await readHostingCost(NOW);
    expect(block.state).toBe("not_connected");
    expect(block.current).toBeUndefined();
  });
});
