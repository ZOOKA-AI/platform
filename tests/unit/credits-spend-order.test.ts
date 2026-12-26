import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), spendCredits: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({ db: { execute: mocks.execute } }));
vi.mock("@/lib/saas/credits", () => ({ spendCredits: mocks.spendCredits }));

import {
  chargeAllowanceThenCredits,
  creditsForWeighted,
} from "@/lib/db/wallet-charge";

/** Owner order 2026-12-03: the monthly allowance first, then purchased credits. */
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function allowanceCovers(remaining: number) {
  mocks.execute.mockResolvedValueOnce([
    { weighted_remaining: String(remaining) },
  ]);
}
function allowanceShort(remaining: number) {
  mocks.execute
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ weighted_remaining: String(remaining) }]);
}

describe("chargeAllowanceThenCredits", () => {
  test.each([
    -100,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    0.5,
    Number.MAX_SAFE_INTEGER + 1,
  ])("invalid usage %s cannot reach either balance", async (weighted) => {
    vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "500");
    await expect(
      chargeAllowanceThenCredits({ organizationId: "org", weighted })
    ).resolves.toEqual({
      ok: false,
      remaining: null,
      creditBalance: null,
    });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.spendCredits).not.toHaveBeenCalled();
  });

  test("zero usage leaves both balances alone even without an allowance", async () => {
    vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "500");
    await expect(
      chargeAllowanceThenCredits({ organizationId: "org", weighted: 0 })
    ).resolves.toEqual({
      ok: true,
      source: "allowance",
      remaining: null,
    });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.spendCredits).not.toHaveBeenCalled();
  });

  test("the allowance pays when it covers the charge; purchased credits are not touched", async () => {
    vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "500");
    allowanceCovers(9000);
    const result = await chargeAllowanceThenCredits({
      organizationId: "org",
      weighted: 1000,
    });
    expect(result).toEqual({ ok: true, source: "allowance", remaining: 9000 });
    expect(mocks.spendCredits).not.toHaveBeenCalled();
  });

  test("with no rate configured, an empty allowance refuses exactly as before", async () => {
    vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "");
    allowanceShort(10);
    const result = await chargeAllowanceThenCredits({
      organizationId: "org",
      weighted: 1000,
    });
    expect(result).toEqual({ ok: false, remaining: 10, creditBalance: null });
    expect(mocks.spendCredits).not.toHaveBeenCalled();
  });

  test("with a rate, an empty allowance falls through to purchased credits at that rate", async () => {
    vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "500");
    allowanceShort(10);
    mocks.spendCredits.mockResolvedValueOnce({
      ok: true,
      balance: 1495,
      duplicate: false,
      credits: 5,
    });
    const result = await chargeAllowanceThenCredits({
      organizationId: "org",
      weighted: 10_000,
    });
    expect(mocks.spendCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org",
        credits: 5,
        key: expect.stringMatching(/^usage:/),
      })
    );
    expect(result).toEqual({
      ok: true,
      source: "credits",
      credits: 5,
      creditBalance: 1495,
    });
  });

  test("when both are short the charge is refused and both balances are reported", async () => {
    vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "500");
    allowanceShort(0);
    mocks.spendCredits.mockResolvedValueOnce({
      ok: false,
      balance: 2,
      reason: "insufficient",
    });
    const result = await chargeAllowanceThenCredits({
      organizationId: "org",
      weighted: 10_000,
    });
    expect(result).toEqual({ ok: false, remaining: 0, creditBalance: 2 });
  });

  test("a tiny charge still costs at least one credit, never zero", () => {
    expect(creditsForWeighted(1, 500)).toBe(1);
    expect(creditsForWeighted(2_000_000, 500)).toBe(1000);
  });
});
