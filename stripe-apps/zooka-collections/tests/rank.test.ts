import { describe, expect, it, vi } from "vitest";
import { draftFollowUp, rankOverdue } from "../src/lib/rank";

const NOW = 1_800_000_000;
const DAY = 86_400;
const inv = (
  id: string,
  amount: number,
  daysLate: number,
  extra: Record<string, unknown> = {}
) => ({
  id,
  status: "open",
  amount_remaining: amount,
  currency: "usd",
  due_date: NOW - daysLate * DAY,
  ...extra,
});

describe("rankOverdue", () => {
  it("keeps only open, unpaid, past-due invoices", () => {
    const out = rankOverdue(
      [
        inv("a", 1000, 5),
        inv("future", 1000, -3),
        inv("paid", 0, 10),
        { ...inv("draft", 1000, 10), status: "draft" },
        { ...inv("nodue", 1000, 0), due_date: null },
      ],
      NOW
    );
    expect(out.map((i) => i.id)).toEqual(["a"]);
  });
  it("puts bigger and older debts first, and de-prioritises heavily retried ones", () => {
    const out = rankOverdue(
      [
        inv("small-new", 5000, 2),
        inv("big-old", 50_000, 40),
        inv("big-retried", 50_000, 40, { attempt_count: 8 }),
      ],
      NOW
    );
    expect(out[0].id).toBe("big-old");
    expect(out.findIndex((i) => i.id === "big-retried")).toBeGreaterThan(0);
  });
});

describe("draftFollowUp", () => {
  const [ranked] = rankOverdue(
    [
      inv("in_1", 12_345, 45, {
        number: "ZK-001",
        customer_name: "Sara",
        hosted_invoice_url: "https://invoice.stripe.com/i/x",
      }),
    ],
    NOW
  );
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

import { draftReminder, rankDueSoon } from "../src/lib/rank";

describe("rankDueSoon", () => {
  it("lists open invoices due within 7 days, soonest first, and excludes overdue or far-off ones", () => {
    const out = rankDueSoon(
      [
        inv("late", 1000, 2),
        inv("tomorrow", 500, -1),
        inv("in5", 9000, -5),
        inv("in10", 9000, -10),
      ],
      NOW
    );
    expect(out.map((i) => i.id)).toEqual(["tomorrow", "in5"]);
    expect(out[0].daysUntilDue).toBe(1);
  });
  it("drafts a friendly Arabic pre-due reminder", () => {
    const [u] = rankDueSoon(
      [inv("in_2", 9900, -1, { number: "ZK-9", customer_name: "مطعم النخيل" })],
      NOW
    );
    expect(draftReminder(u, "ar")).toContain("تستحق بكرة");
    expect(draftReminder(u, "en")).toContain("is due tomorrow");
  });
});

describe("the first day after the due date", () => {
  it("shows a just-overdue invoice immediately, in neither list twice", () => {
    const justLate = {
      id: "j",
      status: "open",
      amount_remaining: 5000,
      currency: "usd",
      due_date: NOW - 1,
    };
    const over = rankOverdue([justLate], NOW);
    expect(over.map((i) => i.id)).toEqual(["j"]);
    expect(over[0].reason.ar).toContain("أقل من يوم");
    expect(rankDueSoon([justLate], NOW)).toEqual([]);
    expect(draftFollowUp(over[0], "en")).toContain(
      "overdue by less than a day"
    );
  });
});

import { calendarDaysBetween, whenDue } from "../src/lib/rank";

describe("calendar wording in the merchant's time zone", () => {
  // 2026-12-10 23:50 Dubai = 19:50 UTC; due 2026-12-11 00:01 Dubai = 20:01 UTC.
  const before = Date.UTC(2026, 11, 10, 19, 50) / 1000;
  const due = Date.UTC(2026, 11, 10, 20, 1) / 1000;
  const after = Date.UTC(2026, 11, 10, 20, 0, 30) / 1000;
  it("says tomorrow before local midnight and today after it", () => {
    expect(whenDue(calendarDaysBetween(before, due, "Asia/Dubai"), "ar")).toBe(
      "بكرة"
    );
    expect(whenDue(calendarDaysBetween(after, due, "Asia/Dubai"), "ar")).toBe(
      "النهارده"
    );
    expect(whenDue(calendarDaysBetween(after, due, "Asia/Dubai"), "en")).toBe(
      "today"
    );
  });
  it("uses the local date, not UTC", () => {
    expect(calendarDaysBetween(before, due, "UTC")).toBe(0);
    expect(calendarDaysBetween(before, due, "America/New_York")).toBe(0);
  });
  it("counts merchant midnights when the runtime displays month/day/year", () => {
    // Some ICU releases use month/day/year for en-CA as well.
    const NativeDateTimeFormat = Intl.DateTimeFormat;
    const formatter = vi
      .spyOn(Intl, "DateTimeFormat")
      .mockImplementation(
        (_locales, options) => new NativeDateTimeFormat("en-US", options)
      );
    try {
      const [invoice] = rankDueSoon(
        [inv("tomorrow", 100, 0, { due_date: due })],
        before,
        7,
        20,
        "Asia/Dubai"
      );
      expect(invoice.daysUntilDue).toBe(1);
      expect(draftReminder(invoice, "ar")).toContain("تستحق بكرة");
      expect(calendarDaysBetween(before, due, "UTC")).toBe(0);

      const localBefore = new Date(2026, 11, 31, 23, 59).getTime() / 1000;
      const localDue = new Date(2027, 0, 1, 0, 1).getTime() / 1000;
      expect(calendarDaysBetween(localBefore, localDue)).toBe(1);
    } finally {
      formatter.mockRestore();
    }
  });
  it("counts local date changes across daylight-saving transitions", () => {
    const seconds = (iso: string) => Date.parse(iso) / 1000;
    const zone = "America/New_York";
    expect(
      calendarDaysBetween(
        seconds("2026-03-07T23:30:00-05:00"),
        seconds("2026-03-09T00:30:00-04:00"),
        zone
      )
    ).toBe(2);
    expect(
      calendarDaysBetween(
        seconds("2026-11-01T00:15:00-04:00"),
        seconds("2026-11-01T23:45:00-05:00"),
        zone
      )
    ).toBe(0);
  });
  it("signs Arabic drafts in Arabic by default", () => {
    const [u] = rankDueSoon(
      [
        {
          id: "x",
          status: "open",
          amount_remaining: 100,
          currency: "usd",
          due_date: NOW + 3 * DAY,
        },
      ],
      NOW,
      7,
      20,
      "UTC"
    );
    expect(draftReminder(u, "ar").trim().endsWith("فريقنا")).toBe(true);
    expect(draftReminder(u, "en").trim().endsWith("Our team")).toBe(true);
  });
});
