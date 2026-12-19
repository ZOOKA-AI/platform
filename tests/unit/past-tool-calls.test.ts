import type { LanguageModelV3Prompt } from "@ai-sdk/provider";
import {
  convertToModelMessages,
  generateText,
  streamText,
  type UIMessage,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, test, vi } from "vitest";
import { restrictedModelFallbackMiddleware } from "@/lib/ai/providers";

const gpt = "openai/gpt-4.1-mini";
const user = {
  role: "user",
  content: [{ type: "text", text: "متابعة" }],
} as const;
const call = (id: string) => ({
  type: "tool-call" as const,
  toolName: "check",
  toolCallId: id,
  input: { value: "hidden-argument" },
});
const output = (id: string) => ({
  type: "tool-result" as const,
  toolName: "check",
  toolCallId: id,
  output: { type: "text" as const, value: "evidence" },
});
const stop = async (): Promise<never> => {
  throw new Error("fixture received prompt");
};

for (const mode of ["stream", "generate"] as const) {
  test.each([
    "input-available",
    "approval-requested",
    "approval-responded",
  ] as const)(
    `${mode} omits a past %s without replaying the action`,
    async (state) => {
      const pending =
        state === "input-available"
          ? { state }
          : state === "approval-requested"
            ? { state, approval: { id: "q" } }
            : { state, approval: { id: "q", approved: true } };
      const history: UIMessage[] = [
        { id: "a", role: "user", parts: [{ type: "text", text: "طلب قديم" }] },
        {
          id: "b",
          role: "assistant",
          parts: [
            { type: "text", text: "قبل الانقطاع" },
            {
              type: "dynamic-tool",
              toolName: "check",
              toolCallId: "incomplete",
              input: { sensitive: "not-for-replay" },
              ...pending,
            },
            {
              type: "dynamic-tool",
              toolName: "read",
              toolCallId: "paired",
              state: "output-available",
              input: {},
              output: "ok",
            },
          ],
        },
        { id: "c", role: "user", parts: [...user.content] },
      ];
      const before = structuredClone(history);
      const wire = new MockLanguageModelV3({
        doGenerate: stop,
        doStream: stop,
      });
      const model = wrapLanguageModel({
        model: wire,
        middleware: restrictedModelFallbackMiddleware(gpt),
      });
      const options = {
        model,
        messages: await convertToModelMessages(history),
        maxRetries: 0,
      };
      if (mode === "stream") {
        const stream = streamText({ ...options, onError: vi.fn() });
        for await (const _ of stream.fullStream) {
          /* drain the fixture */
        }
      } else {
        await expect(generateText(options)).rejects.toThrow(
          "fixture received prompt"
        );
      }
      const requests =
        mode === "stream" ? wire.doStreamCalls : wire.doGenerateCalls;
      expect(requests).toHaveLength(1);
      const sent = JSON.stringify(requests[0].prompt);
      expect(sent).not.toContain("incomplete");
      expect(sent).not.toContain("not-for-replay");
      expect(sent).toContain("قبل الانقطاع");
      expect(sent).toContain("متابعة");
      expect(sent.match(/"toolCallId":"paired"/g)).toHaveLength(2);
      expect(history).toEqual(before);
    }
  );
}
test("includes only matched historical application calls, keeps approvals, provider and current calls", async () => {
  const saved = { role: "assistant" as const, content: [call("repeat")] };
  const provider = {
    role: "assistant" as const,
    content: [{ ...call("server"), providerExecuted: true }],
  };
  const approval = {
    role: "tool" as const,
    content: [
      {
        type: "tool-approval-response" as const,
        approvalId: "p",
        approved: false,
      },
    ],
  };
  const prompt: LanguageModelV3Prompt = [
    saved,
    { role: "user", content: [...user.content] },
    { role: "assistant", content: [call("repeat"), call("lost")] },
    { role: "tool", content: [output("repeat")] },
    { role: "tool", content: [] },
    provider,
    approval,
    { role: "user", content: [...user.content] },
    saved,
  ];
  const before = structuredClone(prompt);
  const params = { prompt };
  const transform = async (id: string) =>
    restrictedModelFallbackMiddleware(id).transformParams?.({
      type: "generate",
      model: new MockLanguageModelV3(),
      params,
    });
  expect(await transform("google/gemini-2.5-flash-lite")).toBe(params);
  const next = await transform(gpt);
  expect(next?.prompt.map((m) => m.role)).toEqual([
    "assistant",
    "user",
    "assistant",
    "tool",
    "assistant",
    "tool",
    "user",
    "assistant",
  ]);
  expect(next?.prompt[0].content).toEqual([
    expect.objectContaining({ type: "text" }),
  ]);
  expect(next?.prompt[2].content).toEqual([
    call("repeat"),
    expect.objectContaining({ type: "text" }),
  ]);
  expect(next?.prompt.slice(4)).toEqual([provider, approval, prompt[7], saved]);
  expect(prompt).toEqual(before);
});
test("an OpenAI fallback receives a clean copy even if the primary is another provider", async () => {
  const prompt: LanguageModelV3Prompt = [
    { role: "assistant", content: [call("abandoned")] },
    { role: "user", content: [...user.content] },
  ];
  const primary = new MockLanguageModelV3({
    doGenerate: async () => {
      throw Object.assign(new Error("limited"), { statusCode: 429 });
    },
  });
  const fallback = new MockLanguageModelV3({ doGenerate: stop });
  const model = wrapLanguageModel({
    model: primary,
    middleware: restrictedModelFallbackMiddleware(
      "google/gemini-2.5-flash-lite",
      {},
      () => fallback,
      () => []
    ),
  });
  await expect(model.doGenerate({ prompt })).rejects.toThrow(
    "fixture received prompt"
  );
  expect(primary.doGenerateCalls[0].prompt).toBe(prompt);
  expect(fallback.doGenerateCalls).toHaveLength(1);
  expect(JSON.stringify(fallback.doGenerateCalls[0].prompt)).not.toContain(
    "hidden-argument"
  );
});

test("does not consume the same ID twice across parallel tools or provider calls", async () => {
  const prompt: LanguageModelV3Prompt = [
    {
      role: "assistant",
      content: [
        call("x"),
        { ...call("x"), toolName: "other" },
        call("x"),
        { ...call("x"), providerExecuted: true, toolName: "provider" },
      ],
    },
    {
      role: "tool",
      content: [
        output("x"),
        { ...output("x"), toolName: "other" },
        output("x"),
      ],
    },
    { role: "user", content: [...user.content] },
  ];
  const params = { prompt };
  const next = await restrictedModelFallbackMiddleware(gpt).transformParams?.({
    type: "stream",
    model: new MockLanguageModelV3(),
    params,
  });
  expect(next).toBe(params);
});
test("a newer turn with a reused ID never supplies an older call's output", async () => {
  const prompt: LanguageModelV3Prompt = [
    { role: "assistant", content: [call("reused")] },
    { role: "user", content: [...user.content] },
    { role: "assistant", content: [call("reused")] },
    { role: "tool", content: [output("reused")] },
    { role: "user", content: [...user.content] },
  ];
  const next = await restrictedModelFallbackMiddleware(gpt).transformParams?.({
    type: "stream",
    model: new MockLanguageModelV3(),
    params: { prompt },
  });
  expect(next?.prompt[0].content).toEqual([
    expect.objectContaining({ type: "text" }),
  ]);
  expect(next?.prompt.slice(1)).toEqual(prompt.slice(1));
});

for (const mode of ["stream", "generate"] as const) {
  test(`${mode} keeps provider results separate from interrupted app calls`, async () => {
    const shared = {
      type: "dynamic-tool",
      toolName: "inspect",
      toolCallId: "same-id",
    } as const;
    const history: UIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "افحص" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            ...shared,
            state: "input-available",
            input: { value: "lost-app-input" },
          },
          { type: "step-start" },
          {
            ...shared,
            providerExecuted: true,
            state: "output-available",
            input: { value: "provider-input" },
            output: "provider-evidence",
          },
        ],
      },
      { id: "u2", role: "user", parts: [...user.content] },
    ];
    const before = structuredClone(history);
    const wire = new MockLanguageModelV3({ doGenerate: stop, doStream: stop });
    const options = {
      model: wrapLanguageModel({
        model: wire,
        middleware: restrictedModelFallbackMiddleware(gpt),
      }),
      messages: await convertToModelMessages(history),
      maxRetries: 0,
    };
    if (mode === "stream") {
      const stream = streamText({ ...options, onError: vi.fn() });
      for await (const _ of stream.fullStream) {
        /* drain */
      }
    } else {
      await expect(generateText(options)).rejects.toThrow(
        "fixture received prompt"
      );
    }
    const requests =
      mode === "stream" ? wire.doStreamCalls : wire.doGenerateCalls;
    expect(requests).toHaveLength(1);
    const sent = JSON.stringify(requests[0].prompt);
    expect(sent).toContain("provider-input");
    expect(sent).toContain("provider-evidence");
    expect(sent).not.toContain("lost-app-input");
    expect(history).toEqual(before);
  });
}
