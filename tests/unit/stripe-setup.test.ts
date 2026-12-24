import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/saas/stripe", () => ({ getStripe: vi.fn() }));

const store = new Map<string, unknown>();
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () =>
            [...store.entries()]
              .map(([key, value]) => ({ key, value }))
              .filter((row) => row.key === currentKey),
        }),
      }),
    }),
    insert: () => ({
      values: (row: { key: string; value: unknown }) => ({
        onConflictDoUpdate: async () => {
          store.set(row.key, row.value);
        },
      }),
    }),
  }),
}));
let currentKey = "stripe_webhook";
vi.mock("drizzle-orm", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    eq: (_column: unknown, value: string) => {
      currentKey = value;
      return value;
    },
  };
});

import {
  ensurePlanPrices,
  ensureWebhook,
  resolveWebhookSecret,
  WEBHOOK_EVENTS,
} from "@/lib/saas/stripe-setup";

function fakeStripe(
  existing: Record<string, { id: string; unit_amount: number }> = {}
) {
  let n = 0;
  return {
    prices: {
      list: vi.fn(async ({ lookup_keys }: { lookup_keys: string[] }) => {
        const hit = existing[lookup_keys[0]];
        return {
          data: hit
            ? [{ ...hit, currency: "usd", recurring: { interval: "month" } }]
            : [],
        };
      }),
      create: vi.fn(async (params: { lookup_key: string }) => ({
        id: `price_new_${params.lookup_key}`,
      })),
    },
    products: { create: vi.fn(async () => ({ id: `prod_${++n}` })) },
    webhookEndpoints: {
      list: vi.fn(async () => ({ data: [] })),
      retrieve: vi.fn(),
      create: vi.fn(async () => ({
        id: "we_1",
        secret: "whsec_test_secret_value",
      })),
    },
    accounts: { retrieve: vi.fn() },
  };
}

beforeEach(() => {
  store.clear();
  vi.stubEnv(
    "WORKSPACE_SECRETS_ENCRYPTION_KEY",
    Buffer.alloc(32, 7).toString("base64")
  );
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ensurePlanPrices", () => {
  it("reuses a matching active price and creates nothing", async () => {
    const stripe = fakeStripe({
      zooka_pro_monthly_usd: { id: "price_pro", unit_amount: 1900 },
      zooka_business_monthly_usd: { id: "price_biz", unit_amount: 4900 },
    });
    const result = await ensurePlanPrices(stripe as never);
    expect(result).toEqual([
      { plan: "pro", priceId: "price_pro", created: false },
      { plan: "business", priceId: "price_biz", created: false },
    ]);
    expect(stripe.prices.create).not.toHaveBeenCalled();
    expect(stripe.products.create).not.toHaveBeenCalled();
  });

  it("creates monthly USD prices at 19 and 49 when none exist", async () => {
    const stripe = fakeStripe();
    const result = await ensurePlanPrices(stripe as never);
    expect(result.map((r) => r.created)).toEqual([true, true]);
    const calls = stripe.prices.create.mock.calls.map(
      ([params]) => params as Record<string, unknown>
    );
    expect(calls.map((c) => c.unit_amount)).toEqual([1900, 4900]);
    expect(
      calls.every(
        (c) =>
          c.currency === "usd" &&
          (c.recurring as { interval: string }).interval === "month"
      )
    ).toBe(true);
  });

  it("replaces a price whose amount no longer matches", async () => {
    const stripe = fakeStripe({
      zooka_pro_monthly_usd: { id: "price_old", unit_amount: 1500 },
    });
    const result = await ensurePlanPrices(stripe as never);
    expect(result[0]).toEqual({
      plan: "pro",
      priceId: "price_new_zooka_pro_monthly_usd",
      created: true,
    });
  });
});

describe("webhook secret", () => {
  it("creates the endpoint with the five billing events and seals the secret, never storing it in clear", async () => {
    const stripe = fakeStripe();
    const result = await ensureWebhook(
      "https://zooka-ai.com/api/stripe/webhook",
      "user-1",
      stripe as never
    );
    expect(result).toEqual({
      endpointId: "we_1",
      created: true,
      source: "new",
    });
    expect(stripe.webhookEndpoints.create).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://zooka-ai.com/api/stripe/webhook",
        enabled_events: WEBHOOK_EVENTS,
      })
    );
    expect(JSON.stringify([...store.values()])).not.toContain(
      "whsec_test_secret_value"
    );
    currentKey = "stripe_webhook";
    expect(await resolveWebhookSecret()).toBe("whsec_test_secret_value");
  });

  it("prefers the environment variable when it is set", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_from_env");
    expect(await resolveWebhookSecret()).toBe("whsec_from_env");
  });

  it("returns null when nothing is configured", async () => {
    expect(await resolveWebhookSecret()).toBeNull();
  });
});
