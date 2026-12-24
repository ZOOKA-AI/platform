import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { describe, expect, it } from "vitest";

import { assistantProducedOutput, classifyTurn } from "@/lib/saas/turn-usage";

// Reproduce the SDK's stored message shape instead of constructing its rawInput marker ourselves.
async function toolMessage(chunks: UIMessageChunk[]): Promise<UIMessage> {
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: "start", messageId: "assistant-current" });
      controller.enqueue({ type: "start-step" });
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.enqueue({ type: "finish-step" });
      controller.enqueue({ type: "finish" });
      controller.close();
    },
  });
  let message: UIMessage | undefined;
  for await (const update of readUIMessageStream({
    stream,
    terminateOnError: true,
  })) {
    message = update;
  }
  if (!message) {
    throw new Error("The SDK did not produce an assistant message");
  }
  return message;
}

function inputRejection(providerExecuted?: boolean): UIMessageChunk[] {
  return [
    {
      type: "tool-input-error",
      toolCallId: "video-call",
      toolName: "generateVideo",
      // Synthetic incident fixture: the old tool limit rejected 1,219 characters before execute.
      input: { prompt: "p".repeat(1219), seconds: 8, mode: "text" },
      errorText: "Invalid input for tool generateVideo",
      providerExecuted,
    },
    {
      type: "tool-output-error",
      toolCallId: "video-call",
      errorText: "Invalid input for tool generateVideo",
      providerExecuted,
    },
  ];
}

describe("turn usage after tool input validation", () => {
  it("does not bill a failed turn containing only a rejected video input", async () => {
    const message = await toolMessage(inputRejection());
    expect(message.parts).toContainEqual(
      expect.objectContaining({
        type: "tool-generateVideo",
        state: "output-error",
        input: undefined,
        rawInput: { prompt: "p".repeat(1219), seconds: 8, mode: "text" },
      })
    );
    expect(assistantProducedOutput([message])).toBe(false);
    expect(classifyTurn({ modelFailed: true, messages: [message] })).toBe(
      "failed_unbilled"
    );
    // The exception only affects failed turns; successful model turns retain their existing policy.
    expect(classifyTurn({ modelFailed: false, messages: [message] })).toBe(
      "billable"
    );
  });

  it.each(["text", "reasoning"] as const)(
    "preserves billing for generated %s before an input rejection",
    async (type) => {
      const message = await toolMessage(inputRejection());
      message.parts.unshift({ type, text: "An answer was already generated." });
      expect(classifyTurn({ modelFailed: true, messages: [message] })).toBe(
        "billable"
      );
    }
  );

  it("does not use an earlier assistant answer to bill the rejected turn", async () => {
    const message = await toolMessage(inputRejection());
    const previous: UIMessage = {
      id: "assistant-earlier",
      role: "assistant",
      parts: [{ type: "text", text: "An answer from an earlier turn." }],
    };
    expect(
      classifyTurn({
        modelFailed: true,
        messages: [previous, message],
        priorIds: new Set([previous.id]),
      })
    ).toBe("failed_unbilled");
  });

  it("preserves billing for a tool execution that failed after accepting its input", async () => {
    const message = await toolMessage([
      {
        type: "tool-input-available",
        toolCallId: "video-call",
        toolName: "generateVideo",
        input: { prompt: "A short video", seconds: 8, mode: "text" },
      },
      {
        type: "tool-output-error",
        toolCallId: "video-call",
        errorText: "Provider timed out after submission",
      },
    ]);
    expect(classifyTurn({ modelFailed: true, messages: [message] })).toBe(
      "billable"
    );
  });

  it.each(["QUEUED", "FAILED"])(
    "preserves billing for an executed tool returning %s",
    async (state) => {
      const message = await toolMessage([
        {
          type: "tool-input-available",
          toolCallId: "video-call",
          toolName: "generateVideo",
          input: { prompt: "A short video", seconds: 8, mode: "text" },
        },
        {
          type: "tool-output-available",
          toolCallId: "video-call",
          output: { state, executionId: "execution-recorded" },
        },
      ]);
      expect(classifyTurn({ modelFailed: true, messages: [message] })).toBe(
        "billable"
      );
    }
  );

  it("does not exempt a tool the provider says it executed", async () => {
    const message = await toolMessage(inputRejection(true));
    expect(classifyTurn({ modelFailed: true, messages: [message] })).toBe(
      "billable"
    );
  });

  it("keeps ambiguous tool failures billable without an input-rejection marker", () => {
    const message = {
      role: "assistant",
      parts: [
        { type: "tool-generateVideo", state: "output-error", input: undefined },
      ],
    };
    expect(classifyTurn({ modelFailed: true, messages: [message] })).toBe(
      "billable"
    );
  });
});
