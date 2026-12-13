import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  minuteBudget,
  sanitizeEvent,
  sentryOptions,
} from "@/lib/observability/sentry-options";
import {
  configuredStripeMode,
  liveStripeAllowed,
  stripeKeyMode,
} from "@/lib/saas/stripe-mode";

const LIVE = `sk_live_${"a".repeat(24)}`;
const TEST = `sk_test_${"a".repeat(24)}`;

describe("Sentry, sized for the free plan", () => {
  test("nothing is sent without a DSN", () => {
    const options = sentryOptions("server", {});
    expect(options.enabled).toBe(false);
    expect(options.dsn).toBeUndefined();
  });

  test("the Marketplace's public DSN switches both sides on; the browser never reads the server-only one", () => {
    expect(
      sentryOptions("server", {
        NEXT_PUBLIC_SENTRY_DSN: "https://k@o1.ingest.sentry.io/1",
      }).enabled
    ).toBe(true);
    expect(
      sentryOptions("client", { SENTRY_DSN: "https://k@o1.ingest.sentry.io/1" })
        .enabled
    ).toBe(false);
  });

  test("errors only, no personal data, and a bounded sample rate", () => {
    const options = sentryOptions("server", {
      SENTRY_DSN: "x",
      SENTRY_SAMPLE_RATE: "7",
    });
    expect(options.sampleRate).toBe(1);
    expect(options.sendDefaultPii).toBe(false);
    expect(options.maxBreadcrumbs).toBe(0);
    expect("tracesSampleRate" in options).toBe(false);
  });

  test("events are stripped of request, user and message", () => {
    const event = sanitizeEvent({
      request: { url: "/x" },
      user: { id: "u" },
      extra: { a: 1 },
      exception: { values: [{ value: "token sk_live_secret" }] },
    });
    expect(event.request).toBeUndefined();
    expect(event.user).toBeUndefined();
    expect(event.exception?.values?.[0]?.value).toBe(
      "Sanitized application error"
    );
  });

  test("a burst is capped per minute, then the window resets", () => {
    let now = 0;
    const allow = minuteBudget(2, () => now);
    expect([allow(), allow(), allow()]).toEqual([true, true, false]);
    now = 60_000;
    expect(allow()).toBe(true);
  });

  test("beforeSend drops events over the budget", () => {
    const options = sentryOptions("server", {
      SENTRY_DSN: "x",
      SENTRY_MAX_EVENTS_PER_MINUTE: "1",
    });
    expect(options.beforeSend({})).not.toBeNull();
    expect(options.beforeSend({})).toBeNull();
  });
});

describe("Stripe: live in Production only, a Sandbox everywhere else", () => {
  test("key modes are read from the prefix only", () => {
    expect(stripeKeyMode(LIVE)).toBe("live");
    expect(stripeKeyMode(TEST)).toBe("test");
    expect(stripeKeyMode("pk_live_x")).toBeNull();
    expect(stripeKeyMode(undefined)).toBeNull();
  });

  test("Production keeps billing with its live key, with no new setting", () => {
    expect(configuredStripeMode(LIVE, "production")).toBe("live");
    expect(liveStripeAllowed({ VERCEL_ENV: "production" })).toBe(true);
  });

  test("a Sandbox key works in previews and development", () => {
    expect(configuredStripeMode(TEST, "preview")).toBe("test");
    expect(configuredStripeMode(TEST, undefined)).toBe("test");
  });

  test("a live key is refused outside Production, and Production never bills against a Sandbox key", () => {
    expect(configuredStripeMode(LIVE, "preview")).toBeNull();
    expect(configuredStripeMode(LIVE, undefined)).toBeNull();
    expect(liveStripeAllowed({ VERCEL_ENV: "preview" })).toBe(false);
    expect(liveStripeAllowed({})).toBe(false);
    expect(configuredStripeMode(TEST, "production")).toBeNull();
  });

  test("the shared client refuses a live key outside Production and accepts it in Production", async () => {
    const { getStripe } = await import("@/lib/saas/stripe");
    vi.stubEnv("STRIPE_SECRET_KEY", LIVE);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(() => getStripe()).toThrow("stripe_live_key_outside_production");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(() => getStripe()).not.toThrow();
    vi.unstubAllEnvs();
  });
});
