import type {
  LanguageModelV3CallOptions,
  LanguageModelV3Prompt,
  LanguageModelV3ToolCallPart,
  LanguageModelV3ToolResultPart,
} from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, it, vi } from "vitest";
import {
  GATEWAY_FALLBACK_MODEL,
  restrictedModelFallbackMiddleware,
} from "@/lib/ai/providers";

const openai = "openai/gpt-6.1-terra";
const google = "google/gemini-2.5-flash-lite";

function call(
  toolCallId: string,
  toolName: string
): LanguageModelV3ToolCallPart {
  return { type: "tool-call", toolCallId, toolName, input: {} };
}

function result(
  toolCallId: string,
  toolName: string
): LanguageModelV3ToolResultPart {
  return {
    type: "tool-result",
    toolCallId,
    toolName,
    output: { type: "text", value: "fixture output" },
  };
}

const model = new MockLanguageModelV3();
async function transform(modelId: string, params: LanguageModelV3CallOptions) {
  const middleware = restrictedModelFallbackMiddleware(modelId);
  return (
    middleware.transformParams?.({ type: "stream", model, params }) ?? params
  );
}

it("keeps clean prompts, registered tools and provider options by reference", async () => {
  const name = "Allowed.tool_2-v1";
  const params: LanguageModelV3CallOptions = {
    prompt: [
      { role: "assistant", content: [call("one", name)] },
      { role: "tool", content: [result("one", name)] },
    ],
    tools: [{ type: "function", name, inputSchema: { type: "object" } }],
  };
  expect(await transform(openai, params)).toBe(params);
});

it.each(["", "line\n", "contains space", "أداة"])(
  "omits both halves of a malformed exchange and keeps valid neighbors (%j)",
  async (badName) => {
    const valid = "Allowed.tool_2-v1";
    const text = { type: "text" as const, text: "keep this" };
    const approval = {
      type: "tool-approval-response" as const,
      approvalId: "other-approval",
      approved: false,
    };
    const validCall = call("parallel", valid);
    const validResult = result("parallel", valid);
    const prompt: LanguageModelV3Prompt = [
      { role: "system", content: "system" },
      { role: "assistant", content: [text, call("reused", valid), validCall] },
      {
        role: "tool",
        content: [result("reused", badName), approval, validResult],
      },
      { role: "user", content: [text] },
      { role: "assistant", content: [call("reused", valid)] },
      { role: "tool", content: [result("reused", valid)] },
      {
        role: "assistant",
        content: [],
        providerOptions: { openai: { store: false } },
      },
    ];
    const before = structuredClone(prompt);
    const params: LanguageModelV3CallOptions = {
      prompt,
      tools: [{ type: "function", name: valid, inputSchema: {} }],
      providerOptions: { openai: { store: false } },
    };
    const next = await transform(openai, params);
    expect(next.tools).toBe(params.tools);
    expect(next.providerOptions).toBe(params.providerOptions);
    expect(prompt).toEqual(before);
    expect(next.prompt[0]).toBe(prompt[0]);
    expect(next.prompt[1].content).toEqual([
      text,
      expect.objectContaining({ type: "text" }),
      validCall,
    ]);
    expect(next.prompt[2].content).toEqual([approval, validResult]);
    expect(next.prompt.slice(3)).toEqual(prompt.slice(3));
    expect(next.prompt[6]).toBe(prompt[6]);
    expect(JSON.stringify(next.prompt[1])).not.toContain("fixture output");
  }
);

it("removes a provider-executed pair in assistant content, including its input and output", async () => {
  const hiddenInput = "synthetic call input";
  const badName = "old tool";
  const params: LanguageModelV3CallOptions = {
    prompt: [
      {
        role: "assistant",
        content: [
          {
            ...call("old", badName),
            input: { value: hiddenInput },
            providerExecuted: true,
          },
          result("old", badName),
        ],
      },
    ],
  };
  const next = await transform(openai, params);
  expect(next.prompt).toEqual([
    { role: "assistant", content: [expect.objectContaining({ type: "text" })] },
  ]);
  const serialized = JSON.stringify(next.prompt);
  for (const value of [hiddenInput, badName, "fixture output"]) {
    expect(serialized).not.toContain(value);
  }
  expect(await transform("anthropic/claude-sonnet", params)).toBe(params);
});

it("keeps an ambiguous provider-managed exchange with its approval while repairing an independent local call", async () => {
  const providerMessage = {
    role: "assistant" as const,
    content: [
      { ...call("provider-call", "provider tool"), providerExecuted: true },
    ],
  };
  const approvalMessage = {
    role: "tool" as const,
    content: [
      {
        type: "tool-approval-response" as const,
        approvalId: "provider-approval",
        approved: false,
      },
    ],
  };
  const ambiguous = { prompt: [providerMessage, approvalMessage] };
  expect(await transform(openai, ambiguous)).toBe(ambiguous);
  const mixed = await transform(openai, {
    prompt: [
      ...ambiguous.prompt,
      { role: "assistant", content: [call("local-id", "local tool")] },
      { role: "tool", content: [result("local-id", "local tool")] },
    ],
  });
  expect(mixed.prompt).toHaveLength(3);
  expect(mixed.prompt[0]).toBe(providerMessage);
  expect(mixed.prompt[1]).toBe(approvalMessage);
  expect(mixed.prompt[2].content).toEqual([
    expect.objectContaining({ type: "text" }),
  ]);
});

it.each(["generate", "stream"] as const)(
  "preserves the primary provider contract and cleans the OpenAI fallback during %s",
  async (mode) => {
    const prompt: LanguageModelV3Prompt = [
      { role: "assistant", content: [call("old", "legacy name")] },
      { role: "tool", content: [result("old", "legacy name")] },
    ];
    const denied = vi.fn(async () => {
      throw Object.assign(new Error("rate limit"), { statusCode: 429 });
    });
    const served = vi.fn(async () => {
      throw new Error("fixture fallback reached");
    });
    const main = new MockLanguageModelV3({
      doStream: denied,
      doGenerate: denied,
    });
    const fallback = new MockLanguageModelV3({
      doStream: served,
      doGenerate: served,
    });
    const model = wrapLanguageModel({
      model: main,
      middleware: restrictedModelFallbackMiddleware(google, {}, () => fallback),
    });
    const request =
      mode === "stream"
        ? model.doStream({ prompt })
        : model.doGenerate({ prompt });
    await expect(request).rejects.toThrow("fixture fallback reached");
    const primaryCalls =
      mode === "stream" ? main.doStreamCalls : main.doGenerateCalls;
    const fallbackCalls =
      mode === "stream" ? fallback.doStreamCalls : fallback.doGenerateCalls;
    expect(primaryCalls[0].prompt).toBe(prompt);
    expect(fallbackCalls).toHaveLength(1);
    expect(fallbackCalls[0].prompt).toEqual([
      {
        role: "assistant",
        content: [expect.objectContaining({ type: "text" })],
      },
    ]);
    expect(await transform(GATEWAY_FALLBACK_MODEL, { prompt })).toMatchObject({
      prompt: fallbackCalls[0].prompt,
    });
  }
);
