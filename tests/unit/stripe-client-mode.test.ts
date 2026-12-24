import { afterEach, beforeEach, expect, test, vi } from "vitest";

const constructed = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("stripe", () => ({
  default: class StripeStub {
    constructor(secret: string, options: unknown) {
      constructed(secret, options);
    }
  },
}));

function fixture(kind: string, mode: string, fill = "a") {
  return [kind, mode, fill.repeat(24)].join("_");
}

beforeEach(() => {
  vi.resetModules();
  constructed.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test.each([
  ["sk", "live", "production"],
  ["rk", "live", "production"],
  ["sk", "test", "preview"],
  ["rk", "test", "development"],
  ["rk", "test", undefined],
] as const)("accepts %s in %s mode on %s", async (kind, mode, environment) => {
  const { getStripe } = await import("@/lib/saas/stripe");
  const key = fixture(kind, mode);
  vi.stubEnv("STRIPE_SECRET_KEY", key);
  vi.stubEnv("VERCEL_ENV", environment);
  const client = getStripe();
  expect(getStripe()).toBe(client);
  expect(constructed).toHaveBeenCalledTimes(1);
  expect(constructed).toHaveBeenCalledWith(key, {
    timeout: 45_000,
    maxNetworkRetries: 2,
  });
});

test("refuses invalid secrets before using a cold or warm client", async () => {
  const { getStripe } = await import("@/lib/saas/stripe");
  const key = fixture("sk", "test");
  vi.stubEnv("VERCEL_ENV", "preview");
  for (const warm of [false, true]) {
    if (warm) {
      vi.stubEnv("STRIPE_SECRET_KEY", key);
      getStripe();
    }
    vi.stubEnv("STRIPE_SECRET_KEY", undefined);
    expect(getStripe).toThrow("STRIPE_SECRET_KEY is not configured");
    for (const malformed of [
      " ",
      fixture("pk", "test"),
      fixture("sk", "other"),
      fixture("rk", "test", "_"),
      key.slice(0, 8),
      ` ${key}`,
      `${key}\n`,
      `${key}!`,
      `${key} ${key}`,
    ]) {
      vi.stubEnv("STRIPE_SECRET_KEY", malformed);
      expect(getStripe).toThrow("stripe_invalid_secret_key");
    }
    expect(constructed).toHaveBeenCalledTimes(warm ? 1 : 0);
  }
});

test("enforces mode on every call and rotates cached credentials", async () => {
  const { getStripe } = await import("@/lib/saas/stripe");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("STRIPE_SECRET_KEY", fixture("rk", "test"));
  expect(getStripe).toThrow("stripe_test_key_in_production");
  vi.stubEnv("STRIPE_SECRET_KEY", fixture("rk", "live"));
  const first = getStripe();
  vi.stubEnv("STRIPE_SECRET_KEY", fixture("rk", "live", "b"));
  const second = getStripe();
  expect(second).not.toBe(first);

  for (const target of ["preview", "development", undefined]) {
    vi.stubEnv("VERCEL_ENV", target);
    expect(getStripe).toThrow("stripe_live_key_outside_production");
  }
  vi.stubEnv("STRIPE_SECRET_KEY", fixture("sk", "test"));
  const sandbox = getStripe();
  expect(sandbox).not.toBe(second);
  vi.stubEnv("VERCEL_ENV", "production");
  expect(getStripe).toThrow("stripe_test_key_in_production");
  expect(constructed).toHaveBeenCalledTimes(3);
});
