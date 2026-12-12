import type { LanguageModelV3Prompt } from "@ai-sdk/provider";
import { expect, test } from "vitest";
import { dropPriorTurnReasoning } from "@/lib/ai/openai-tool-history";
import { restrictedModelFallbackMiddleware } from "@/lib/ai/providers";

// The shape the SDK gives an OpenAI reasoning part replayed from a saved turn: an item id and
// encrypted content only the provider that wrote it can verify (synthetic values).
const priorReasoning = {
  type: "reasoning" as const,
  text: "",
  providerOptions: { openai: { itemId: "rs_synthetic_prior", reasoningEncryptedContent: "gAAAA-synthetic" } },
};

const prompt: LanguageModelV3Prompt = [
  { role: "system", content: "You are Zooka." },
  { role: "user", content: [{ type: "text", text: "first question" }] },
  { role: "assistant", content: [priorReasoning, { type: "text", text: "first answer" }] },
  { role: "user", content: [{ type: "text", text: "second question" }] },
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "", providerOptions: { openai: { itemId: "rs_current_turn" } } },
      { type: "tool-call", toolCallId: "call_1", toolName: "getWeather", input: { city: "Dubai" } },
    ],
  },
  {
    role: "tool",
    content: [{ type: "tool-result", toolCallId: "call_1", toolName: "getWeather", output: { type: "json", value: { c: 30 } } }],
  },
];

test("drops reasoning from earlier turns and keeps the current turn's reasoning and tool exchange", () => {
  const out = dropPriorTurnReasoning(prompt);
  const serialized = JSON.stringify(out);
  expect(serialized).not.toContain("rs_synthetic_prior");
  expect(serialized).not.toContain("gAAAA-synthetic");
  // Everything else is unchanged: the earlier answer, the current reasoning, the tool pair.
  expect(serialized).toContain("first answer");
  expect(serialized).toContain("rs_current_turn");
  expect(out).toHaveLength(prompt.length);
  expect(out[4]).toBe(prompt[4]);
  expect(out[5]).toBe(prompt[5]);
});

test("returns the same prompt when there is nothing to drop", () => {
  const plain: LanguageModelV3Prompt = [
    { role: "user", content: [{ type: "text", text: "hi" }] },
    { role: "assistant", content: [{ type: "text", text: "hello" }] },
    { role: "user", content: [{ type: "text", text: "again" }] },
  ];
  expect(dropPriorTurnReasoning(plain)).toBe(plain);
  expect(dropPriorTurnReasoning([{ role: "user", content: [{ type: "text", text: "only" }] }])).toHaveLength(1);
});

test("an earlier assistant turn that held only reasoning keeps its place with empty text", () => {
  const onlyReasoning: LanguageModelV3Prompt = [
    { role: "user", content: [{ type: "text", text: "a" }] },
    { role: "assistant", content: [priorReasoning] },
    { role: "user", content: [{ type: "text", text: "b" }] },
  ];
  const out = dropPriorTurnReasoning(onlyReasoning);
  expect(out).toHaveLength(3);
  expect(out[1]).toEqual({ role: "assistant", content: [{ type: "text", text: "" }] });
});

test("the OpenAI request boundary applies it; other providers' prompts are untouched", async () => {
  const openai = restrictedModelFallbackMiddleware("openai/gpt-5-mini", {}, () => {
    throw new Error("Unexpected fallback");
  });
  const params = { prompt } as never;
  const transformed = (await openai.transformParams?.({ params, type: "stream", model: {} as never })) as {
    prompt: LanguageModelV3Prompt;
  };
  expect(JSON.stringify(transformed.prompt)).not.toContain("gAAAA-synthetic");

  const google = restrictedModelFallbackMiddleware("google/gemini-2.5-flash-lite", {}, () => {
    throw new Error("Unexpected fallback");
  });
  expect(await google.transformParams?.({ params, type: "stream", model: {} as never })).toBe(params);
});
