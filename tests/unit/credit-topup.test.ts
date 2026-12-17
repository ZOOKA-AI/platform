import { afterEach, describe, expect, it, vi } from "vitest";

import {
  creditsTopupEnabled,
  planTopup,
  settleTopupSession,
  TOPUP_METADATA_KIND,
  topupConfigProblem,
  topupDescription,
  topupFromSession,
  topupLedgerKey,
  topupTestConfigured,
} from "../../lib/saas/credit-topup";

/** Buying credits runs in Stripe TEST mode only, behind its own switch (owner order 2026-12-03). */
describe("credit top-up switch", () => {
  it("is off unless the variable is exactly true", () => {
    expect(creditsTopupEnabled(undefined)).toBe(false);
    for (const value of ["", "1", "TRUE", "yes", "on", "false"]) {
      expect(creditsTopupEnabled(value)).toBe(false);
    }
    expect(creditsTopupEnabled("true")).toBe(true);
  });
});

describe("isolated checkout credentials", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["sk_test_fixture", "rk_test_fixture"])(
    "accepts the test key %s with a signing secret",
    (key) => {
      vi.stubEnv("STRIPE_SECRET_KEY_TEST", key);
      vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", "whsec_fixture");
      expect(topupTestConfigured()).toBe(true);
      vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", "");
      expect(topupTestConfigured()).toBe(false);
    }
  );
  it.each(["sk_live_fixture", "rk_live_fixture", "pk_test_fixture", ""])(
    "refuses %s even in the test variable",
    (key) => {
      vi.stubEnv("STRIPE_SECRET_KEY_TEST", key);
      vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", "whsec_fixture");
      expect(topupTestConfigured()).toBe(false);
    }
  );
  it("keeps test credits out of production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(creditsTopupEnabled("true")).toBe(false);
  });
});

describe("planTopup", () => {
  it("prices every published pack at 100 credits per USD", () => {
    expect(planTopup("mini")).toEqual({
      packId: "mini",
      usd: 5,
      credits: 500,
      amount: 500,
    });
    expect(planTopup("basic")?.credits).toBe(1000);
    expect(planTopup("plus")?.credits).toBe(1500);
    expect(planTopup("boost")?.credits).toBe(2000);
    expect(planTopup("power")?.credits).toBe(3000);
    expect(planTopup("max")?.credits).toBe(5000);
    expect(planTopup("ultra")?.credits).toBe(10_000);
  });

  it("refuses anything that is not a published pack", () => {
    expect(planTopup("free")).toBeNull();
    expect(planTopup("MINI")).toBeNull();
    expect(planTopup("")).toBeNull();
    expect(planTopup(undefined)).toBeNull();
    expect(planTopup(20)).toBeNull();
    expect(planTopup({ id: "mini" })).toBeNull();
  });

  it("shows the buyer the credits, not a number to interpret", () => {
    const plan = planTopup("boost");
    expect(plan && topupDescription(plan)).toBe(
      "2,000 ZOOKA Credits (100 credits per USD)"
    );
  });
});

describe("topupFromSession", () => {
  const paid = {
    id: "cs_test_123",
    payment_status: "paid",
    mode: "payment",
    livemode: false,
    client_reference_id: "13c70401-c383-4be4-91f2-116065d26e56",
    amount_total: 2000,
    currency: "usd",
    metadata: {
      kind: TOPUP_METADATA_KIND,
      testMode: "true",
      organizationId: "13c70401-c383-4be4-91f2-116065d26e56",
      pack: "boost",
      credits: "2000",
    },
  };

  it("turns a paid credit session into a grant with a stable ledger key", () => {
    expect(topupFromSession(paid)).toEqual({
      organizationId: "13c70401-c383-4be4-91f2-116065d26e56",
      credits: 2000,
      key: topupLedgerKey("cs_test_123"),
      reference: "cs_test_123",
      packId: "boost",
      amountTotal: 2000,
      currency: "usd",
    });
    expect(topupLedgerKey("cs_test_123")).toBe("stripe:topup:cs_test_123");
  });

  it.each([
    { livemode: true },
    { mode: "subscription" },
    { amount_total: 100 },
    { currency: "eur" },
    { client_reference_id: "other" },
    { metadata: { ...paid.metadata, credits: "2000junk" } },
    { metadata: { ...paid.metadata, testMode: "false" } },
  ])("refuses an inconsistent provider receipt", (change) => {
    expect(topupFromSession({ ...paid, ...change })).toBeNull();
  });

  it("ignores a subscription checkout or any other event", () => {
    expect(
      topupFromSession({
        ...paid,
        metadata: { kind: "plan", organizationId: "o", credits: "1" },
      })
    ).toBeNull();
    expect(topupFromSession({ ...paid, metadata: null })).toBeNull();
  });

  it("never grants before the money is actually paid", () => {
    expect(topupFromSession({ ...paid, payment_status: "unpaid" })).toBeNull();
    expect(topupFromSession({ ...paid, payment_status: null })).toBeNull();
  });

  it("refuses a session that does not say who gets the credits or how many", () => {
    expect(topupFromSession({ ...paid, id: null })).toBeNull();
    expect(
      topupFromSession({
        ...paid,
        metadata: { ...paid.metadata, organizationId: "" },
      })
    ).toBeNull();
    expect(
      topupFromSession({
        ...paid,
        metadata: { ...paid.metadata, credits: "0" },
      })
    ).toBeNull();
    expect(
      topupFromSession({
        ...paid,
        metadata: { ...paid.metadata, credits: "-500" },
      })
    ).toBeNull();
    expect(
      topupFromSession({
        ...paid,
        metadata: { ...paid.metadata, credits: "lots" },
      })
    ).toBeNull();
  });
});

describe("Adaptive Pricing and return-page settlement", () => {
  const org = "11111111-1111-4111-8111-111111111111";
  const base = {
    id: "cs_test_returnpage0001",
    payment_status: "paid",
    mode: "payment",
    livemode: false,
    client_reference_id: org,
    metadata: {
      kind: TOPUP_METADATA_KIND,
      organizationId: org,
      pack: "mini",
      credits: "500",
      testMode: "true",
    },
  };

  it("accepts a USD pack paid in AED through currency_conversion", () => {
    const grant = topupFromSession({
      ...base,
      amount_total: 1910,
      currency: "aed",
      currency_conversion: { amount_total: 500, source_currency: "usd" },
    });
    expect(grant?.credits).toBe(500);
  });

  it("refuses a local-currency payment whose USD source amount does not match the pack", () => {
    expect(
      topupFromSession({
        ...base,
        amount_total: 1910,
        currency: "aed",
        currency_conversion: { amount_total: 100, source_currency: "usd" },
      })
    ).toBeNull();
    expect(
      topupFromSession({ ...base, amount_total: 500, currency: "aed" })
    ).toBeNull();
  });

  it("grants once from Stripe's own session, and a second return is a duplicate", async () => {
    const seen = new Set<string>();
    const deps = {
      retrieve: async () => ({ ...base, amount_total: 500, currency: "usd" }),
      grant: async (g: { key: string; credits: number }) => {
        const duplicate = seen.has(g.key);
        seen.add(g.key);
        return { ok: true, balance: 500, duplicate };
      },
    };
    const first = await settleTopupSession(
      { sessionId: base.id, organizationId: org },
      deps
    );
    const second = await settleTopupSession(
      { sessionId: base.id, organizationId: org },
      deps
    );
    expect(first).toEqual({ status: "granted", credits: 500, balance: 500 });
    expect(second.status).toBe("duplicate");
    expect(seen.size).toBe(1);
  });

  it("never grants another workspace's session, a malformed id, an unpaid session or a live id", async () => {
    let granted = 0;
    const grant = async () => {
      granted += 1;
      return { ok: true, balance: 0 };
    };
    const retrieve = async () => ({
      ...base,
      amount_total: 500,
      currency: "usd",
    });
    expect(
      (
        await settleTopupSession(
          {
            sessionId: base.id,
            organizationId: "22222222-2222-4222-8222-222222222222",
          },
          { retrieve, grant }
        )
      ).status
    ).toBe("invalid");
    expect(
      (
        await settleTopupSession(
          { sessionId: "cs_live_abcdefghijkl", organizationId: org },
          { retrieve, grant }
        )
      ).status
    ).toBe("invalid");
    expect(
      (
        await settleTopupSession(
          { sessionId: "../../x", organizationId: org },
          { retrieve, grant }
        )
      ).status
    ).toBe("invalid");
    expect(
      (
        await settleTopupSession(
          { sessionId: base.id, organizationId: org },
          {
            retrieve: async () => ({
              ...base,
              payment_status: "unpaid",
              amount_total: 500,
              currency: "usd",
            }),
            grant,
          }
        )
      ).status
    ).toBe("pending");
    expect(
      (
        await settleTopupSession(
          { sessionId: base.id, organizationId: org },
          {
            retrieve: async () => ({
              ...base,
              id: "cs_test_otherSession01",
              amount_total: 500,
              currency: "usd",
            }),
            grant,
          }
        )
      ).status
    ).toBe("invalid");
    expect(
      (
        await settleTopupSession(
          { sessionId: base.id, organizationId: org },
          {
            retrieve: async () => {
              throw new Error("down");
            },
            grant,
          }
        )
      ).status
    ).toBe("unavailable");
    expect(granted).toBe(0);
  });
});

describe("pasted test credentials", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("tolerates surrounding whitespace from a dashboard paste", () => {
    vi.stubEnv("STRIPE_SECRET_KEY_TEST", "  sk_test_fixture\n");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", "whsec_fixture \n");
    expect(topupTestConfigured()).toBe(true);
    expect(topupConfigProblem()).toBeNull();
  });
  it("names the wrong key type by its public prefix only", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", "whsec_fixture");
    vi.stubEnv("STRIPE_SECRET_KEY_TEST", "pk_test_fixture");
    expect(topupConfigProblem()).toBe("test_key_pk_test");
    vi.stubEnv("STRIPE_SECRET_KEY_TEST", "sk_live_fixture");
    expect(topupConfigProblem()).toBe("test_key_sk_live");
    vi.stubEnv("STRIPE_SECRET_KEY_TEST", "garbage");
    expect(topupConfigProblem()).toBe("test_key_unrecognized");
    expect(topupConfigProblem()).not.toContain("garbage");
  });
});
