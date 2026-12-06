import { simulateReadableStream, stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { progressGuard } from "@/lib/ai/agent/progress-guard";

it.each([false, true])(
  "SDK continues after a read, stops on failure=%s, and never forces writes",
  async (failed) => {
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
              ? "listGitHubRepos"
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
    const tools = {
      showTaskProgress: tool({
        inputSchema: z.object({ done: z.boolean() }),
        execute: async ({ done }) => ({
          steps: [{ status: done ? "done" : "pending" }],
        }),
      }),
      listGitHubRepos: tool({ inputSchema: z.object({}), execute: read }),
      sendGmailMessage: tool({
        inputSchema: z.object({}),
        needsApproval: true,
        execute: write,
      }),
    };
    const result = streamText({
      model,
      prompt: "Inspect the repository",
      tools,
      stopWhen: stepCountIs(16),
      prepareStep: ({ steps }) =>
        progressGuard(steps, Object.keys(tools)) ?? {},
    });
    expect(await result.text).toBe("Scoped result.");
    expect(read).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    expect(model.doStreamCalls[1].tools?.map((entry) => entry.name)).toEqual([
      "listGitHubRepos",
    ]);
    if (failed) {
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
