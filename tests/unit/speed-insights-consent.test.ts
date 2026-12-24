import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CookieConsent } from "@/components/cookie-consent";

const state = vi.hoisted(() => ({
  consent: null as "accepted" | "rejected" | null,
  metrics: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: () => [state.consent, vi.fn()],
}));
vi.mock("@vercel/analytics/next", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/next", () => ({
  SpeedInsights: (props: unknown) => {
    state.metrics(props);
    return null;
  },
}));
vi.mock("next/script", () => ({ default: () => null }));

beforeEach(() => {
  state.metrics.mockClear();
  vi.stubGlobal("window", {
    location: { origin: "https://zooka.test" },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Speed Insights on public pages", () => {
  it.each([
    ["production", null],
    ["production", "rejected"],
    ["preview", "accepted"],
    ["development", "accepted"],
  ] as const)(
    "omits performance measurement in %s with %s consent",
    (env, consent) => {
      vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", env);
      state.consent = consent;
      renderToStaticMarkup(createElement(CookieConsent, { lang: "ar" }));
      expect(state.metrics).not.toHaveBeenCalled();
    }
  );

  it("accepts public metrics without query parameters and discards private routes", () => {
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    state.consent = "accepted";
    renderToStaticMarkup(createElement(CookieConsent, { lang: "en" }));
    expect(state.metrics).toHaveBeenCalledOnce();
    const { beforeSend } = state.metrics.mock.calls[0][0];
    expect(
      beforeSend({
        type: "vital",
        url: "https://zooka.test/pricing?campaign=sample#monthly",
      })
    ).toEqual({
      type: "vital",
      url: "https://zooka.test/pricing",
      route: "/pricing",
    });
    for (const url of [
      "https://zooka.test/workspace",
      "https://zooka.test/chat/example",
      "https://zooka.test/api/auth/callback?code=fixture",
      "https://example.invalid/pricing",
      "http://[invalid",
    ]) {
      expect(beforeSend({ type: "vital", url })).toBeNull();
    }
  });
});
