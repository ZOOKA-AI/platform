import { simulateReadableStream, stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { progressGuard } from "@/lib/ai/agent/progress-guard";
import { createExecutionLedger } from "@/lib/ai/execution-ledger";

it.each([
  { failed: false, offList: false },
  { failed: true, offList: false },
  { failed: false, offList: true },
])(
  "SDK enforces the prepared step (read failure=$failed, off-list callback=$offList)",
  async ({ failed, offList }) => {
    const read = vi.fn(async () =>
      failed ? { error: "provider unavailable" } : { items: [] }
    );
    const write = vi.fn(async () => ({ ok: true }));
    let stepIndex = 0;
    const model = new MockLanguageModelV3({
      doStream: async (options) => {
        const index = stepIndex++;
        const usage = {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        };
        const toolName =
          index === 0
            ? "showTaskProgress"
            : index === 1
              ? offList
                ? "showTaskProgress"
                : "listGitHubRepos"
              : "showTaskProgress";
        if (options.toolChoice?.type === "none" || index > 2) {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: "text-start", id: "answer" },
                { type: "text-delta", id: "answer", delta: "Scoped result." },
                { type: "text-end", id: "answer" },
                {
                  type: "finish",
                  finishReason: { unified: "stop", raw: undefined },
                  usage,
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: "tool-call",
                toolName,
                toolCallId: `call-${index}`,
                input: JSON.stringify({ done: index === 2 }),
              },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: undefined },
                usage,
              },
            ],
          }),
        };
      },
    });
    const ledger = createExecutionLedger({
      enforceStepToolScope: true,
      log: vi.fn(),
    });
    const plan = vi.fn(async ({ done }: { done: boolean }) => ({
      steps: [{ status: done ? "done" : "pending" }],
    }));
    const tools = ledger.wrapTools({
      showTaskProgress: tool({
        inputSchema: z.object({ done: z.boolean() }),
        execute: plan,
      }),
      listGitHubRepos: tool({ inputSchema: z.object({}), execute: read }),
      sendGmailMessage: tool({
        inputSchema: z.object({}),
        needsApproval: true,
        execute: write,
      }),
    });
    const result = streamText({
      model,
      prompt: "Inspect the repository",
      tools,
      stopWhen: stepCountIs(16),
      prepareStep: ({ steps }) => {
        const policy = progressGuard(steps, Object.keys(tools));
        const activeTools = (policy?.activeTools ??
          Object.keys(tools)) as (keyof typeof tools)[];
        return {
          ...policy,
          activeTools,
          experimental_context: new Set(activeTools),
        };
      },
    });
    expect(await result.text).toBe("Scoped result.");
    if (offList) {
      expect(read).not.toHaveBeenCalled();
      expect(plan).toHaveBeenCalledOnce();
      expect(ledger.entries()[1]).toMatchObject({
        tool: "showTaskProgress",
        status: "BLOCKED",
        attempts: 0,
        errorCode: "step_tool_not_allowed",
      });
    } else {
      expect(read).toHaveBeenCalledOnce();
    }
    expect(write).not.toHaveBeenCalled();
    expect(model.doStreamCalls[1].tools?.map((entry) => entry.name)).toEqual([
      "listGitHubRepos",
    ]);
    if (failed || offList) {
      expect(model.doStreamCalls[2].tools ?? []).toHaveLength(0);
      expect(model.doStreamCalls[2].toolChoice).toEqual({ type: "none" });
    } else {
      expect(model.doStreamCalls[2].toolChoice).toEqual({ type: "required" });
      expect(
        model.doStreamCalls[2].tools?.map((entry) => entry.name).sort()
      ).toEqual(["listGitHubRepos", "showTaskProgress"]);
    }
  }
);

it("executes only eligible approved calls before the first model step, independently per request", async () => {
  const execute = vi.fn(async () => ({ ok: true }));
  const definition = tool({
    inputSchema: z.object({}),
    needsApproval: true,
    execute,
  });
  async function resume(scope?: Set<string>) {
    const ledger = createExecutionLedger({
      enforceStepToolScope: true,
      log: vi.fn(),
    });
    const result = streamText({
      model: new MockLanguageModelV3({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              {
                type: "finish",
                finishReason: { unified: "stop", raw: undefined },
                usage: {
                  inputTokens: {
                    total: 1,
                    noCache: 1,
                    cacheRead: 0,
                    cacheWrite: 0,
                  },
                  outputTokens: { total: 1, text: 1, reasoning: 0 },
                },
              },
            ],
          }),
        }),
      }),
      experimental_context: scope,
      tools: ledger.wrapTools({ fixture: definition }),
      messages: [
        { role: "user", content: "Inspect the local fixture." },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolName: "fixture",
              toolCallId: "local-call",
              input: {},
            },
            {
              type: "tool-approval-request",
              toolCallId: "local-call",
              approvalId: "local-approval",
            },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-approval-response",
              approvalId: "local-approval",
              approved: true,
            },
          ],
        },
      ],
    });
    await result.consumeStream();
    return ledger.entries()[0];
  }
  const [approved, unavailable, missing] = await Promise.all([
    resume(new Set(["fixture"])),
    resume(new Set()),
    resume(),
  ]);
  expect(execute).toHaveBeenCalledOnce();
  expect(approved).toMatchObject({ approved: true, status: "SUCCESS" });
  for (const denied of [unavailable, missing]) {
    expect(denied).toMatchObject({
      approved: false,
      status: "BLOCKED",
      attempts: 0,
    });
  }
});

it("requests approval only for a tool eligible on the step", async () => {
  const decide = vi.fn(async () => true);
  const execute = vi.fn(async () => ({ ok: true }));
  const ledger = createExecutionLedger({
    enforceStepToolScope: true,
    log: vi.fn(),
  });
  const guarded = ledger.wrapTools({
    fixture: tool({
      inputSchema: z.object({}),
      needsApproval: decide,
      execute,
    }),
  }).fixture;
  const request = { toolCallId: "local", messages: [] };
  if (typeof guarded.needsApproval !== "function") {
    throw new Error("Expected a scoped approval predicate");
  }
  expect(
    await guarded.needsApproval(
      {},
      { ...request, experimental_context: new Set() }
    )
  ).toBe(false);
  expect(decide).not.toHaveBeenCalled();
  expect(
    await guarded.needsApproval(
      {},
      { ...request, experimental_context: new Set(["fixture"]) }
    )
  ).toBe(true);
  expect(decide).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
});
