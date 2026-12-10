import { describe, expect, it } from "vitest";
import { draftFollowUp, rankOverdue } from "../src/lib/rank";

const NOW = 1_800_000_000;
const DAY = 86_400;
const inv = (id: string, amount: number, daysLate: number, extra: Record<string, unknown> = {}) => ({
  id, status: "open", amount_remaining: amount, currency: "usd", due_date: NOW - daysLate * DAY, ...extra,
});

describe("rankOverdue", () => {
  it("keeps only open, unpaid, past-due invoices", () => {
    const out = rankOverdue([
      inv("a", 1000, 5), inv("future", 1000, -3), inv("paid", 0, 10),
      { ...inv("draft", 1000, 10), status: "draft" }, { ...inv("nodue", 1000, 0), due_date: null },
    ], NOW);
    expect(out.map((i) => i.id)).toEqual(["a"]);
  });
  it("puts bigger and older debts first, and de-prioritises heavily retried ones", () => {
    const out = rankOverdue([inv("small-new", 5_000, 2), inv("big-old", 50_000, 40), inv("big-retried", 50_000, 40, { attempt_count: 8 })], NOW);
    expect(out[0].id).toBe("big-old");
    expect(out.findIndex((i) => i.id === "big-retried")).toBeGreaterThan(0);
  });
});

describe("draftFollowUp", () => {
  const [ranked] = rankOverdue([inv("in_1", 12_345, 45, { number: "ZK-001", customer_name: "Sara", hosted_invoice_url: "https://invoice.stripe.com/i/x" })], NOW);
  it("writes Arabic with the amount, days and pay link", () => {
    const text = draftFollowUp(ranked, "ar", "ZOOKA AI");
    expect(text).toContain("ZK-001");
    expect(text).toContain("45");
    expect(text).toContain("https://invoice.stripe.com/i/x");
    expect(text).toMatch(/أكثر من شهر/);
  });
  it("writes English and falls back gracefully without a name", () => {
    const text = draftFollowUp({ ...ranked, customer_name: null }, "en");
    expect(text.startsWith("Hi there,")).toBe(true);
    expect(text).toContain("45 days overdue");
  });
});
