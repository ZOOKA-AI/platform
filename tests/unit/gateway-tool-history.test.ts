import {
  APICallError,
  type LanguageModelV3Prompt,
  type LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import {
  convertToModelMessages,
  simulateReadableStream,
  stepCountIs,
  streamText,
  tool,
  type UIMessage,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import { recoverUnknownTool } from "@/lib/ai/agent/unknown-tool-recovery";
import { restrictedModelFallbackMiddleware } from "@/lib/ai/providers";

const modelId = "openai/gpt-6.1-terra";
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function badRequest(message: string) {
  return new APICallError({
    message,
    statusCode: 400,
    isRetryable: false,
    url: "https://gateway.invalid/fixture",
    requestBodyValues: {},
  });
}

function validateToolNames(prompt: LanguageModelV3Prompt) {
  for (const message of prompt) {
    if (message.role !== "assistant" && message.role !== "tool") {
      continue;
    }
    for (const part of message.content) {
      if (part.type !== "tool-call" && part.type !== "tool-result") {
        continue;
      }
      if (!part.toolName || /[^a-zA-Z0-9_.-]/.test(part.toolName)) {
        throw badRequest("Invalid input item name");
      }
    }
  }
}

function gatewayModel(model: MockLanguageModelV3) {
  return wrapLanguageModel({
    model,
    middleware: restrictedModelFallbackMiddleware(modelId, {}, () => {
      throw new Error("Unexpected fallback");
    }),
  });
}

async function readReply(
  stream: AsyncIterable<{ type: string; error?: unknown; text?: string }>
) {
  let text = "";
  for await (const part of stream) {
    if (part.type === "error") {
      throw part.error;
    }
    if (part.type === "text-delta") {
      text += part.text;
    }
  }
  return text;
}

function answer() {
  return {
    stream: simulateReadableStream<LanguageModelV3StreamPart>({
      chunks: [
        { type: "text-start", id: "answer" },
        { type: "text-delta", id: "answer", delta: "Fixture reply." },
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

test("a saved malformed tool error allows a subsequent chat reply and preserves a valid historical exchange", async () => {
  const history: UIMessage[] = [
    {
      role: "user",
      id: "first",
      parts: [{ type: "text", text: "First turn" }],
    },
    {
      role: "assistant",
      id: "past",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "readUsage",
          toolCallId: "valid",
          state: "output-available",
          input: {},
          output: "fixture usage",
        },
        {
          type: "dynamic-tool",
          toolName: "read usage",
          toolCallId: "invalid",
          state: "output-error",
          input: {},
          errorText: "Fixture error",
        },
      ],
    },
    { role: "user", id: "next", parts: [{ type: "text", text: "Next turn" }] },
  ];
  const execute = vi.fn(async () => "unrequested execution");
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      validateToolNames(prompt);
      return answer();
    },
  });
  const result = streamText({
    model: gatewayModel(model),
    messages: await convertToModelMessages(history),
    tools: { readUsage: tool({ inputSchema: z.object({}), execute }) },
    maxRetries: 2,
    onError: vi.fn(),
  });

  expect(await readReply(result.fullStream)).toBe("Fixture reply.");
  expect(model.doStreamCalls).toHaveLength(1);
  const { prompt, tools } = model.doStreamCalls[0];
  expect(tools?.map((t) => t.name)).toEqual(["readUsage"]);
  expect(prompt).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        role: "assistant",
        content: expect.arrayContaining([
          expect.objectContaining({
            type: "tool-call",
            toolName: "readUsage",
            toolCallId: "valid",
          }),
        ]),
      }),
      expect.objectContaining({
        role: "tool",
        content: expect.arrayContaining([
          expect.objectContaining({
            type: "tool-result",
            toolName: "readUsage",
            toolCallId: "valid",
            output: { type: "text", value: "fixture usage" },
          }),
        ]),
      }),
    ])
  );
  expect(JSON.stringify(prompt)).not.toContain('"toolCallId":"invalid"');
  expect(execute).not.toHaveBeenCalled();
});

test("a malformed unknown call recovers within the same turn without dispatching a tool", async () => {
  const execute = vi.fn(async () => "unrequested execution");
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt, tools }) => {
      validateToolNames(prompt);
      if (!tools?.length) {
        return answer();
      }
      return {
        stream: simulateReadableStream<LanguageModelV3StreamPart>({
          chunks: [
            {
              type: "tool-call",
              toolName: "read usage",
              toolCallId: "invalid",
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
    },
  });
  const result = streamText({
    model: gatewayModel(model),
    prompt: "Start the fixture",
    tools: { readUsage: tool({ inputSchema: z.object({}), execute }) },
    prepareStep: ({ steps }) => recoverUnknownTool(steps),
    stopWhen: stepCountIs(3),
    maxRetries: 2,
    onError: vi.fn(),
  });

  expect(await readReply(result.fullStream)).toBe("Fixture reply.");
  expect(model.doStreamCalls).toHaveLength(2);
  const recovery = model.doStreamCalls[1];
  expect(recovery.tools ?? []).toHaveLength(0);
  expect(JSON.stringify(recovery.prompt)).not.toContain(
    '"toolCallId":"invalid"'
  );
  expect(execute).not.toHaveBeenCalled();
});

test("another non-retryable 400 reaches the stream once", async () => {
  const rejection = badRequest("Unsupported request parameter");
  const model = new MockLanguageModelV3({
    doStream: async () => {
      throw rejection;
    },
  });
  const result = streamText({
    model: gatewayModel(model),
    prompt: "Valid prompt",
    maxRetries: 2,
    onError: vi.fn(),
  });
  const errors: unknown[] = [];
  for await (const part of result.fullStream) {
    if (part.type === "error") {
      errors.push(part.error);
    }
  }
  expect(errors).toEqual([rejection]);
  expect(model.doStreamCalls).toHaveLength(1);
});
