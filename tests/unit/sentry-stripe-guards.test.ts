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
    expect(options.beforeSend({})).toBeNull();
    expect(
      sentryOptions("client", { NEXT_PUBLIC_SENTRY_DSN: " " }).enabled
    ).toBe(false);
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
    expect("tracesSampler" in options).toBe(false);
    expect("replaysSessionSampleRate" in options).toBe(false);
    expect("replaysOnErrorSampleRate" in options).toBe(false);
    expect(options.dataCollection).toMatchObject({
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
      genAI: { inputs: false, outputs: false },
    });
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
    expect(event.extra).toBeUndefined();
    expect(event.exception?.values?.[0]?.value).toBe(
      "Sanitized application error"
    );
  });

  test.each(["server", "client"] as const)(
    "%s sends only fixed error fields and trusted release metadata",
    (side) => {
      const release = "a".repeat(40);
      const options = sentryOptions(side, {
        NEXT_PUBLIC_SENTRY_DSN: "fixture",
        NEXT_PUBLIC_VERCEL_ENV: "preview",
        NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: release,
      });
      const privateText = "private_fixture";
      const path = `/chat/${privateText}?query=${privateText}`;
      const event = {
        event_id: "f".repeat(32),
        message: privateText,
        transaction: path,
        release: privateText,
        environment: privateText,
        logentry: { message: privateText, params: [privateText] },
        request: { url: path, data: privateText },
        user: { id: privateText },
        tags: { path },
        contexts: { nextjs: { request_path: path } },
        breadcrumbs: [{ message: privateText }],
        fingerprint: [privateText],
        extra: { body: privateText },
        attachments: [{ data: privateText }],
        exception: {
          values: [
            {
              type: "TypeError",
              value: privateText,
              stacktrace: {
                frames: [{ filename: path, vars: { input: privateText } }],
              },
            },
            { type: privateText, value: privateText },
          ],
        },
      };
      const result = options.beforeSend(event);
      expect(result).not.toBe(event);
      expect(result?.event_id).not.toBe(event.event_id);
      expect(JSON.parse(JSON.stringify(result))).toEqual({
        event_id: expect.stringMatching(/^[0-9a-f]{32}$/),
        environment: "preview",
        release,
        level: "error",
        fingerprint: [side, "TypeError"],
        exception: {
          values: [{ type: "TypeError", value: "Sanitized application error" }],
        },
      });
    }
  );

  test("rejects attachments and non-error events", () => {
    const options = sentryOptions("server", { SENTRY_DSN: "fixture" });
    const hint = {
      attachments: [{ filename: "private.txt", data: "private_fixture" }],
    };
    expect(options.beforeSend({}, hint)).toBeNull();
    expect(options.beforeSend({ type: "transaction" })).toBeNull();
    expect(options.beforeSend({ type: "replay_event" })).toBeNull();
  });

  test("only the approved snapshot survives SDK changes and late attachments", () => {
    const options = sentryOptions("server", { SENTRY_DSN: "fixture" });
    const on = vi.fn();
    options.integrations[0].setup({ on });
    expect(on).toHaveBeenCalledWith("beforeEnvelope", expect.any(Function));
    const filter = on.mock.calls[0][1];
    const event = options.beforeSend({});
    const expected = structuredClone(event);
    const extra = { message: "private_fixture" };
    const payload = Object.assign(event ?? {}, extra);
    const envelope = [extra, [[{ type: "event", ...extra }, payload]]];
    filter(envelope);
    expect(envelope).toEqual([
      { event_id: event?.event_id, sent_at: expect.any(String) },
      [[{ type: "event" }, expected]],
    ]);
    const internal = [extra, [[{ type: "event" }, extra]]];
    filter(internal);
    expect(internal).toEqual([{}, []]);
    const attached = [
      extra,
      [
        [{ type: "event" }, options.beforeSend({})],
        [{ type: "attachment" }, "private_fixture"],
      ],
    ];
    filter(attached);
    expect(attached).toEqual([{}, []]);
  });

  test("discards untrusted types and build labels", () => {
    const marker = "private_fixture";
    const options = sentryOptions("server", {
      SENTRY_DSN: "fixture",
      VERCEL_ENV: marker,
      VERCEL_GIT_COMMIT_SHA: marker,
    });
    const result = options.beforeSend({
      exception: { values: [{ type: marker, value: marker }] },
    });
    expect(result?.fingerprint).toEqual(["server", "Error"]);
    expect(result?.release).toBeUndefined();
    expect(result?.environment).toBe("development");
    expect(JSON.stringify(result)).not.toContain(marker);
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
