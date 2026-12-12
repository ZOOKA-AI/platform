import { describe, expect, it, vi } from "vitest";
import {
  GATEWAY_FALLBACK_MODEL,
  isHistoryShapeError,
  isTransientProviderError,
  restrictedModelFallbackMiddleware,
} from "@/lib/ai/providers";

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
    const out = await middleware.wrapStream!({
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
    const out = await middleware.wrapStream!({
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
    const out = await middleware.wrapStream!({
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
      middleware.wrapStream!({
        doStream: async () => {
          throw overloaded;
        },
        params: { prompt: [] },
      } as never)
    ).rejects.toBe(overloaded);
    expect(groq).not.toHaveBeenCalled();
  });
});
