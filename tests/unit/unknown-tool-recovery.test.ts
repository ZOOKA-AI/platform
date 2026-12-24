import { simulateReadableStream, stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import { recoverUnknownTool } from "@/lib/ai/agent/unknown-tool-recovery";

test("an unknown tool call finishes with text and no additional tools", async () => {
  const execute = vi.fn(async () => "approved result");
  const model = new MockLanguageModelV3({
    doStream: async (options) => {
      const usage = {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      };
      if (options.tools?.length) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: "tool-call",
                toolName: "allowed",
                toolCallId: "allowed-1",
                input: "{}",
              },
              {
                type: "tool-call",
                toolName: "missing",
                toolCallId: "unknown-1",
                input: "{}",
              },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: undefined },
                usage,
              },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "answer" },
            { type: "text-delta", id: "answer", delta: "Recovered answer." },
            { type: "text-end", id: "answer" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: undefined },
              usage,
            },
          ],
        }),
      };
    },
  });
  const result = streamText({
    model,
    prompt: "Do the work",
    tools: { allowed: tool({ inputSchema: z.object({}), execute }) },
    stopWhen: stepCountIs(3),
    prepareStep: ({ steps }) => recoverUnknownTool(steps),
  });

  expect(await result.text).toBe("Recovered answer.");
  expect(model.doStreamCalls).toHaveLength(2);
  expect(model.doStreamCalls[1].tools?.length ?? 0).toBe(0);
  expect(execute).toHaveBeenCalledOnce();
});
