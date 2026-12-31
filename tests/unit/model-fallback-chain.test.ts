import { APICallError } from "@ai-sdk/provider";
import { generateText, wrapLanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import {
  GATEWAY_FALLBACK_MODEL,
  isHistoryShapeError,
  isTransientProviderError,
  restrictedModelFallbackMiddleware,
} from "@/lib/ai/providers";
import { requireTestMethod } from "./require-test-fixture";

const invalidToolName = Object.assign(
  new Error(
    "Invalid 'input[7].name': string does not match pattern '^[a-zA-Z0-9_-]+$'."
  ),
  { statusCode: 400 }
);
const encryptedReasoning = Object.assign(
  new Error("The encrypted content for item rs_123 could not be verified."),
  { statusCode: 400 }
);
const overloaded = Object.assign(
  new Error("Service Unavailable: upstream overloaded"),
  { statusCode: 503 }
);

const promptWithBrokenHistory = [
  { role: "user", content: [{ type: "text", text: "hi" }] },
  {
    role: "assistant",
    content: [
      {
        type: "reasoning",
        text: "x",
        providerOptions: { openai: { reasoningEncryptedContent: "enc" } },
      },
      { type: "text", text: "ok" },
    ],
  },
  { role: "user", content: [{ type: "text", text: "again" }] },
];

describe("model failures recover instead of stopping the reply", () => {
  it("classifies history 400s and transient provider errors", () => {
    expect(isHistoryShapeError(invalidToolName)).toBe(true);
    expect(isHistoryShapeError(encryptedReasoning)).toBe(true);
    expect(
      isHistoryShapeError(new Error("outer", { cause: encryptedReasoning }))
    ).toBe(true);
    expect(
      isHistoryShapeError(
        Object.assign(new Error("bad key"), { statusCode: 401 })
      )
    ).toBe(false);
    expect(isTransientProviderError(overloaded)).toBe(true);
    expect(
      isTransientProviderError(
        Object.assign(new Error("x"), { name: "AbortError" })
      )
    ).toBe(false);
    expect(isTransientProviderError(new Error("boom"))).toBe(false);
  });

  it("an invalid tool name in history is retried once on the same model with history cleaned", async () => {
    const onFallback = vi.fn();
    const fallback = vi.fn();
    const sameModelStream = vi.fn(async () => ({ stream: "same" }));
    const middleware = restrictedModelFallbackMiddleware(
      "openai/gpt-5.4-mini",
      { onFallback },
      fallback,
      () => []
    );
    const out = await requireTestMethod(
      middleware,
      "wrapStream"
    )({
      doStream: async () => {
        throw invalidToolName;
      },
      model: { doStream: sameModelStream },
      params: { prompt: promptWithBrokenHistory },
    } as never);
    expect(out).toEqual({ stream: "same" });
    expect(fallback).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
    const sent = (
      sameModelStream.mock.calls[0] as unknown as [
        { prompt: typeof promptWithBrokenHistory },
      ]
    )[0].prompt;
    expect(JSON.stringify(sent)).not.toContain("reasoningEncryptedContent");
  });

  it("encrypted reasoning after a model switch is cleaned, and a second failure moves to the fallback", async () => {
    const fallbackStream = vi.fn(async () => ({ stream: "fallback" }));
    const middleware = restrictedModelFallbackMiddleware(
      "openai/gpt-5.4-mini",
      {},
      () => ({ doStream: fallbackStream }) as never,
      () => []
    );
    const out = await requireTestMethod(
      middleware,
      "wrapStream"
    )({
      doStream: async () => {
        throw encryptedReasoning;
      },
      model: {
        doStream: async () => {
          throw overloaded;
        },
      },
      params: { prompt: promptWithBrokenHistory },
    } as never);
    expect(out).toEqual({ stream: "fallback" });
  });

  it("walks to another provider when the gateway fallback is down too", async () => {
    const onFallback = vi.fn();
    const groqStream = vi.fn(async () => ({ stream: "groq" }));
    const middleware = restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      { onFallback },
      () =>
        ({
          doStream: async () => {
            throw overloaded;
          },
        }) as never,
      () => [
        {
          id: "groq/gpt-oss-120b",
          model: () => ({ doStream: groqStream }) as never,
        },
      ]
    );
    const out = await requireTestMethod(
      middleware,
      "wrapStream"
    )({
      doStream: async () => {
        throw overloaded;
      },
      params: { prompt: [] },
    } as never);
    expect(out).toEqual({ stream: "groq" });
    expect(onFallback).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: "groq/gpt-oss-120b" })
    );
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ to: GATEWAY_FALLBACK_MODEL })
    );
  });

  it("never uses a provider that automatic admission excluded", async () => {
    const groq = vi.fn();
    const id = "google/gemini-2.5-flash-lite";
    const middleware = restrictedModelFallbackMiddleware(
      id,
      { admittedModels: [id] },
      vi.fn(),
      () => [{ id: "groq/gpt-oss-120b", model: groq }]
    );
    await expect(
      requireTestMethod(
        middleware,
        "wrapStream"
      )({
        doStream: async () => {
          throw overloaded;
        },
        params: { prompt: [] },
      } as never)
    ).rejects.toBe(overloaded);
    expect(groq).not.toHaveBeenCalled();
  });

  const abortError = Object.assign(new Error("This operation was aborted"), {
    name: "AbortError",
  });

  it.each(["stream", "generate"] as const)(
    "a %s cancelled during the gateway fallback starts no other provider",
    async (mode) => {
      const controller = new AbortController();
      const groq = vi.fn();
      const fallbackCall = async () => {
        controller.abort();
        throw abortError;
      };
      const middleware = restrictedModelFallbackMiddleware(
        "google/gemini-2.5-flash-lite",
        {},
        () => ({ doStream: fallbackCall, doGenerate: fallbackCall }) as never,
        () => [{ id: "groq/gpt-oss-120b", model: groq }]
      );
      const failing = async () => {
        throw overloaded;
      };
      const options = {
        doStream: failing,
        doGenerate: failing,
        params: { prompt: [], abortSignal: controller.signal },
      } as never;
      const run =
        mode === "stream"
          ? requireTestMethod(middleware, "wrapStream")(options)
          : requireTestMethod(middleware, "wrapGenerate")(options);
      await expect(run).rejects.toBe(abortError);
      expect(groq).not.toHaveBeenCalled();
    }
  );

  it("an already cancelled request is not handed to any fallback", async () => {
    const controller = new AbortController();
    controller.abort();
    const fallback = vi.fn();
    const groq = vi.fn();
    const middleware = restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      {},
      fallback,
      () => [{ id: "groq/gpt-oss-120b", model: groq }]
    );
    await expect(
      requireTestMethod(
        middleware,
        "wrapStream"
      )({
        doStream: async () => {
          throw overloaded;
        },
        params: { prompt: [], abortSignal: controller.signal },
      } as never)
    ).rejects.toBe(overloaded);
    expect(fallback).not.toHaveBeenCalled();
    expect(groq).not.toHaveBeenCalled();
  });

  it("an abort wrapped inside another error also stops the chain", async () => {
    const groq = vi.fn();
    const wrapped = new Error("stream failed", { cause: abortError });
    const middleware = restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      {},
      () =>
        ({
          doStream: async () => {
            throw wrapped;
          },
        }) as never,
      () => [{ id: "groq/gpt-oss-120b", model: groq }]
    );
    await expect(
      requireTestMethod(
        middleware,
        "wrapStream"
      )({
        doStream: async () => {
          throw overloaded;
        },
        params: { prompt: [] },
      } as never)
    ).rejects.toBe(wrapped);
    expect(groq).not.toHaveBeenCalled();
  });
});

describe.each(["stream", "generate"] as const)(
  "billing stops %s provider attempts",
  (mode) => {
    const quota = Object.assign(new Error("quota_for_entity_exceeded"), {
      statusCode: 402,
      isRetryable: true,
    });
    const rateLimit = Object.assign(new Error("rate limit exceeded"), {
      statusCode: 429,
    });
    const wrapped = Object.assign(new Error("unavailable", { cause: quota }), {
      statusCode: 503,
      isRetryable: true,
    });
    it.each([
      { label: "initial HTTP 402", first: quota, next: null, retry: 0 },
      {
        label: "history retry rejected by billing",
        first: invalidToolName,
        next: null,
        retry: 1,
      },
      {
        label: "nested fallback HTTP 402 after a 429",
        first: rateLimit,
        next: wrapped,
        retry: 0,
      },
      {
        label: "gateway quota code in an error response",
        first: rateLimit,
        next: { data: { error: { code: "quota_for_entity_exceeded" } } },
        retry: 0,
      },
      {
        label: "initial 429 with a quota denial in the response body",
        first: {
          status: 429,
          responseBody: '{"error":{"type":"quota_for_entity_exceeded"}}',
        },
        next: null,
        retry: 0,
      },
    ])("stops on $label", async ({ first, next, retry }) => {
      const requested = vi.fn().mockRejectedValue(first);
      const cleaned = vi.fn().mockRejectedValue(wrapped);
      const fallback = vi.fn().mockRejectedValue(next);
      const direct = vi.fn().mockResolvedValue({ stream: "unexpected" });
      const onFallback = vi.fn();
      const middleware = restrictedModelFallbackMiddleware(
        "google/gemini-2.5-flash-lite",
        { onFallback },
        () => ({ doStream: fallback, doGenerate: fallback }) as never,
        () => [
          {
            id: "groq/gpt-oss-120b",
            model: () => ({ doStream: direct, doGenerate: direct }) as never,
          },
        ]
      );
      const options = {
        doStream: requested,
        doGenerate: requested,
        model: { doStream: cleaned, doGenerate: cleaned },
        params: { prompt: [] },
      } as never;
      const run =
        mode === "stream"
          ? requireTestMethod(middleware, "wrapStream")(options)
          : requireTestMethod(middleware, "wrapGenerate")(options);
      const result = await Promise.resolve(run).catch(
        (error: unknown) => error
      );
      expect(direct).not.toHaveBeenCalled();
      expect(requested).toHaveBeenCalledOnce();
      expect(cleaned).toHaveBeenCalledTimes(retry);
      expect(fallback).toHaveBeenCalledTimes(next ? 1 : 0);
      expect(onFallback).toHaveBeenCalledTimes(next ? 1 : 0);
      expect(result).toMatchObject({ statusCode: 402, isRetryable: false });
    });
  }
);

it("a wrapped gateway billing denial does not restart the SDK retry loop", async () => {
  const requested = new MockLanguageModelV3({
    doGenerate: async () => {
      throw Object.assign(new Error("rate limit"), { statusCode: 429 });
    },
  });
  const fallback = new MockLanguageModelV3({
    doGenerate: async () => {
      throw new APICallError({
        url: "https://gateway.invalid/fixture",
        requestBodyValues: {},
        statusCode: 503,
        isRetryable: true,
        message: "Upstream unavailable",
        cause: { status: 402, code: "quota_for_entity_exceeded" },
      });
    },
  });
  const direct = vi.fn();
  const model = wrapLanguageModel({
    model: requested,
    middleware: restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      {},
      () => fallback,
      () => [{ id: "groq/gpt-oss-120b", model: direct }]
    ),
  });
  await expect(
    generateText({ model, prompt: "Synthetic test", maxRetries: 2 })
  ).rejects.toMatchObject({ statusCode: 402, isRetryable: false });
  expect(requested.doGenerateCalls).toHaveLength(1);
  expect(fallback.doGenerateCalls).toHaveLength(1);
  expect(direct).not.toHaveBeenCalled();
});
