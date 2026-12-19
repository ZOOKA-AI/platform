import type {
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import {
  convertToModelMessages,
  generateText,
  simulateReadableStream,
  streamText,
  tool,
  type UIMessage,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { rebuildApprovalHistory } from "@/lib/ai/approval-history";
import { createExecutionLedger } from "@/lib/ai/execution-ledger";
import { restrictedModelFallbackMiddleware } from "@/lib/ai/providers";

const modelId = "openai/gpt-4.1-mini";
const now = new Date("2026-12-18T00:00:00.000Z");
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const finishReason = { unified: "stop" as const, raw: undefined };
const text = { type: "text" as const, text: "اختبار محلي" };
const pending = (key: string) => ({
  type: "tool-counter",
  toolCallId: key,
  state: "approval-requested",
  input: { key },
  approval: { id: `approval-${key}` },
});
const answered = (key: string, approved = true) => ({
  ...pending(key),
  state: "approval-responded",
  approval: { id: `approval-${key}`, approved },
});
const stale = answered("past");
const fresh = pending("current");

async function run(
  mode: "generate" | "stream",
  storedParts: unknown[],
  decisionParts: unknown[],
  newTurn = false
) {
  const rows = [
    { role: "user", id: "one", parts: [text], createdAt: now },
    { role: "assistant", id: "two", parts: storedParts, createdAt: now },
  ];
  const client = [{ role: "assistant", id: "two", parts: decisionParts }];
  if (newTurn) {
    client.push({ role: "user", id: "three", parts: [text] });
  }
  const original = structuredClone(rows);
  const rebuilt = rebuildApprovalHistory(
    client,
    rows,
    (stored) => structuredClone(stored) as UIMessage[],
    now
  );
  if (!rebuilt.ok) {
    throw new Error(rebuilt.reason);
  }
  const uiBefore = structuredClone(rebuilt.messages);
  const messages = await convertToModelMessages(rebuilt.messagesForModel);
  const calls: string[] = [];
  const counter = tool({
    inputSchema: z.object({ key: z.string() }),
    needsApproval: true,
    execute: async ({ key }) => {
      calls.push(key);
      return { ok: true };
    },
  });
  const ledger = createExecutionLedger({
    enforceStepToolScope: true,
    log: vi.fn(),
  });
  const wrapped = ledger.wrapTools({ counter });
  const wire = new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text", text: "ok" }],
      finishReason,
      usage,
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream<LanguageModelV3StreamPart>({
        chunks: [
          { type: "text-start", id: "out" },
          { type: "text-delta", id: "out", delta: "ok" },
          { type: "text-end", id: "out" },
          { type: "finish", finishReason, usage },
        ],
      }),
    }),
  });
  const model = wrapLanguageModel({
    model: wire,
    middleware: restrictedModelFallbackMiddleware(modelId),
  });
  const options = {
    model,
    messages,
    tools: wrapped,
    experimental_context: new Set(["counter"]),
    maxRetries: 0,
  };
  const answer =
    mode === "stream"
      ? await streamText(options).text
      : (await generateText(options)).text;
  const requests =
    mode === "stream" ? wire.doStreamCalls : wire.doGenerateCalls;
  return {
    calls,
    prompt: requests[0].prompt,
    requestCount: requests.length,
    answer,
    original,
    rows,
    uiBefore,
    uiAfter: rebuilt.messages,
    messages,
  };
}

for (const mode of ["stream", "generate"] as const) {
  describe(mode, () => {
    test("a later user message cannot replay a stored decision", async () => {
      const { calls, prompt } = await run(mode, [stale], [stale], true);
      expect(calls).toEqual([]);
      expect(JSON.stringify(prompt)).not.toContain("approval-past");
      expect(JSON.stringify(prompt)).not.toContain('"toolCallId":"past"');
    });
    test("one current approval executes once with the stored input", async () => {
      const { calls, prompt } = await run(
        mode,
        [fresh],
        [{ ...answered("current"), input: { key: "client" } }]
      );
      expect(calls).toEqual(["current"]);
      expect(JSON.stringify(prompt)).toContain('"tool-result"');
      expect(JSON.stringify(prompt)).not.toContain("approval-current");
    });
    test("a current denial never executes", async () => {
      const { calls } = await run(mode, [fresh], [answered("current", false)]);
      expect(calls).toEqual([]);
    });
    test("a completed historical operation and a fresh answer do not double execute", async () => {
      const { calls } = await run(
        mode,
        [{ ...stale, state: "output-available", output: { ok: true } }, fresh],
        [answered("current")]
      );
      expect(calls).toEqual(["current"]);
    });
    test.each([true, false])(
      "stored approval with no result cannot replay beside a new decision (%s)",
      async (approved) => {
        const result = await run(
          mode,
          [stale, fresh],
          [answered("current", approved)]
        );
        expect(result.calls).toEqual(approved ? ["current"] : []);
        expect(result.requestCount).toBe(1);
        expect(result.answer).toBe("ok");
        expect(result.rows).toEqual(result.original);
        expect(result.uiAfter).toEqual(result.uiBefore);
        expect(result.uiAfter[1].parts[0]).toEqual(stale);
        expect(JSON.stringify(result.messages)).not.toContain("approval-past");
      }
    );
    test("provider approval is not forwarded again beside a fresh decision", async () => {
      const result = await run(
        mode,
        [{ ...stale, providerExecuted: true }, fresh],
        [answered("current")]
      );
      expect(result.calls).toEqual(["current"]);
      expect(JSON.stringify(result.prompt)).not.toContain("approval-past");
    });
    test("two fresh decisions keep both inputs and honor a denial", async () => {
      const { calls } = await run(
        mode,
        [pending("first"), fresh],
        [answered("first", false), answered("current")]
      );
      expect(calls).toEqual(["current"]);
    });
    test("a resultless older approval in a separate step stays inert", async () => {
      const { calls } = await run(
        mode,
        [stale, { type: "step-start" }, fresh],
        [answered("current")]
      );
      expect(calls).toEqual(["current"]);
    });
  });
}
test.each([
  { ...pending("other"), toolCallId: fresh.toolCallId },
  { ...pending("other"), approval: fresh.approval },
])("ambiguous pending approval is refused (%o)", (other) => {
  const result = rebuildApprovalHistory(
    [{ role: "assistant", parts: [answered("current")] }],
    [{ id: "two", role: "assistant", parts: [other, fresh], createdAt: now }],
    (rows) => rows as UIMessage[],
    now
  );
  expect(result).toEqual({ ok: false, reason: "unknown_or_used" });
});

test("a different turn may reuse a completed call ID with a new approval ID", async () => {
  const completed = {
    ...stale,
    toolCallId: fresh.toolCallId,
    state: "output-available",
    output: { previous: true },
  };
  const rebuilt = rebuildApprovalHistory(
    [{ role: "assistant", parts: [answered("current")] }],
    [
      { id: "a", role: "assistant", parts: [completed], createdAt: now },
      { id: "b", role: "user", parts: [text], createdAt: now },
      { id: "c", role: "assistant", parts: [fresh], createdAt: now },
    ],
    (rows) => rows as UIMessage[],
    now
  );
  if (!rebuilt.ok) {
    throw new Error(rebuilt.reason);
  }
  expect(rebuilt.messages[0].parts).toEqual([completed]);
  const messages = await convertToModelMessages(rebuilt.messagesForModel);
  const serialized = JSON.stringify(messages);
  expect(serialized).toContain('"previous":true');
  expect(serialized).not.toContain("approval-past");
  expect(serialized).toContain("approval-current");
});

test.each([
  { parts: [fresh, pending("other")], next: false },
  { parts: [fresh], next: true },
  { parts: [fresh, { type: "step-start" }, text], next: false },
])(
  "refuses partial, mixed-turn and old-step authorization (%o)",
  ({ parts, next }) => {
    const result = rebuildApprovalHistory(
      [
        { role: "assistant", parts: [answered("current")] },
        ...(next ? [{ id: "next", role: "user", parts: [text] }] : []),
      ],
      [{ id: "one", role: "assistant", parts, createdAt: now }],
      (rows) => rows as UIMessage[],
      now
    );
    expect(result).toEqual({ ok: false, reason: "unknown_or_used" });
  }
);
test("only one of two repeated calls consumes the sole output", async () => {
  const call = {
    type: "tool-call" as const,
    toolCallId: "repeated",
    toolName: "counter",
    input: {},
  };
  const prompt: LanguageModelV3Prompt = [
    { role: "assistant", content: [{ ...call }, { ...call }] },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolName: "counter",
          toolCallId: "repeated",
          output: { type: "text", value: "once" },
        },
      ],
    },
    { role: "user", content: [text] },
  ];
  const original = structuredClone(prompt);
  const next = await restrictedModelFallbackMiddleware(
    modelId
  ).transformParams?.({
    type: "stream",
    model: new MockLanguageModelV3(),
    params: { prompt },
  });
  expect(next?.prompt[0].content).toEqual([
    expect.objectContaining({ type: "text" }),
    call,
  ]);
  expect(next?.prompt.slice(1)).toEqual(prompt.slice(1));
  expect(prompt).toEqual(original);
});
