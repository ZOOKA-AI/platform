import { describe, expect, it, vi } from "vitest";
import {
  GATEWAY_FALLBACK_MODEL,
  isRateLimitedModelError,
  restrictedModelFallbackMiddleware,
} from "@/lib/ai/providers";
import { requireTestMethod } from "./require-test-fixture";

const rateLimited = Object.assign(
  new Error(
    "Rate limit exceeded for google/gemini-2.5-flash-lite for provider vertex: this team's limit of 5 requests per minute (per region) was reached. Retry after 5s."
  ),
  {
    name: "GatewayRateLimitError",
    statusCode: 429,
    type: "rate_limit_exceeded",
  }
);

describe("rate-limited model requests fall back instead of cutting the reply", () => {
  it("recognizes the gateway rate limit, also when wrapped", () => {
    expect(isRateLimitedModelError(rateLimited)).toBe(true);
    expect(
      isRateLimitedModelError(new Error("outer", { cause: rateLimited }))
    ).toBe(true);
    expect(
      isRateLimitedModelError(
        Object.assign(new Error("x"), { statusCode: 401 })
      )
    ).toBe(false);
    expect(isRateLimitedModelError(new Error("invalid tool input"))).toBe(
      false
    );
  });

  it("a 429 on a step is answered by the fallback model and reported", async () => {
    const onFallback = vi.fn();
    const fallbackStream = vi.fn(async () => ({ stream: "fallback" }));
    const middleware = restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      { onFallback },
      () => ({ doStream: fallbackStream }) as never
    );
    const out = await requireTestMethod(
      middleware,
      "wrapStream"
    )({
      doStream: async () => {
        throw rateLimited;
      },
      params: { prompt: [] },
    } as never);
    expect(out).toEqual({ stream: "fallback" });
    expect(fallbackStream).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "google/gemini-2.5-flash-lite",
        to: GATEWAY_FALLBACK_MODEL,
      })
    );
  });

  it("other errors still surface, and the fallback model itself never falls back", async () => {
    const plain = restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      {},
      () => ({ doStream: vi.fn() }) as never
    );
    await expect(
      requireTestMethod(
        plain,
        "wrapStream"
      )({
        doStream: async () => {
          throw new Error("boom");
        },
        params: { prompt: [] },
      } as never)
    ).rejects.toThrow("boom");
    const self = restrictedModelFallbackMiddleware(
      GATEWAY_FALLBACK_MODEL,
      {},
      () => ({ doStream: vi.fn() }) as never
    );
    await expect(
      requireTestMethod(
        self,
        "wrapStream"
      )({
        doStream: async () => {
          throw rateLimited;
        },
        params: { prompt: [] },
      } as never)
    ).rejects.toThrow(/Rate limit/);
  });

  it("does not call or report a fallback excluded by automatic admission", async () => {
    const id = "google/gemini-2.5-flash-lite";
    const fallback = vi.fn();
    const onFallback = vi.fn();
    const middleware = restrictedModelFallbackMiddleware(
      id,
      { onFallback, admittedModels: [id] },
      fallback
    );
    const fail = async () => {
      throw rateLimited;
    };
    const input = { doStream: fail, doGenerate: fail, params: { prompt: [] } };
    await expect(
      requireTestMethod(middleware, "wrapStream")(input as never)
    ).rejects.toBe(rateLimited);
    await expect(
      requireTestMethod(middleware, "wrapGenerate")(input as never)
    ).rejects.toBe(rateLimited);
    expect(fallback).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
  });
});
