import { Chat } from "@ai-sdk/react";
import type { UIMessageChunk } from "ai";
import { describe, expect, it, vi } from "vitest";
import {
  applyRecordedApproval,
  type ChatApprovalDecision,
} from "@/lib/ai/chat-approval-decision";
import { createChatApprovalDelivery } from "@/lib/ai/chat-approval-delivery";
import type { ChatMessage } from "@/lib/types";

const decision: ChatApprovalDecision = {
  messageId: "assistant-1",
  toolCallId: "call-1",
  approvalId: "approval-1",
  approved: true,
};

function receipt(decision: ChatApprovalDecision) {
  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({
        type: "data-chat-approval",
        data: decision,
        transient: true,
      });
      controller.close();
    },
  });
}

describe("chat approval delivery", () => {
  it("does not dispatch a second decision while one request is in flight", async () => {
    const delivery = createChatApprovalDelivery("chat-1");
    let finish!: () => void;
    const oneRequest = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const submit = vi.fn(() => oneRequest);
    const first = delivery.submit(decision, submit);

    await expect(
      delivery.submit({ ...decision, approved: false }, submit)
    ).resolves.toEqual({ state: "busy" });
    expect(submit).toHaveBeenCalledOnce();
    finish();
    await expect(first).resolves.toEqual({
      state: "unconfirmed",
      errorReported: false,
    });
  });

  it("releases after the real SDK resolves an onError and waits for an explicit retry", async () => {
    const delivery = createChatApprovalDelivery("chat-1");
    const transport = {
      sendMessages: vi
        .fn()
        .mockRejectedValueOnce(new Error("admission unavailable"))
        .mockImplementationOnce(async () => receipt(decision)),
      reconnectToStream: vi.fn(async () => null),
    };
    const onError = vi.fn(() => {
      delivery.reportTransportError();
    });
    const chat = new Chat<ChatMessage>({
      id: "chat-1",
      transport,
      onError,
      onData: (part) => {
        if (part.type === "data-chat-approval") {
          delivery.acknowledge(part.data);
        }
      },
    });
    const send = () =>
      chat.sendMessage(undefined, { body: { approvalDecision: decision } });

    await expect(delivery.submit(decision, send)).resolves.toEqual({
      state: "unconfirmed",
      errorReported: true,
    });
    expect(onError).toHaveBeenCalledOnce();
    expect(transport.sendMessages).toHaveBeenCalledOnce();

    await expect(delivery.submit(decision, send)).resolves.toEqual({
      state: "recorded",
      decision,
    });
    expect(transport.sendMessages).toHaveBeenCalledTimes(2);
    await expect(
      delivery.submit({ ...decision, approved: false }, send)
    ).resolves.toEqual({ state: "recorded", decision });
    expect(transport.sendMessages).toHaveBeenCalledTimes(2);
  });

  it("matches all receipt fields and remembers committed approval despite interrupted streaming", async () => {
    const delivery = createChatApprovalDelivery("chat-1");
    const rejected = vi.fn(async () => {
      delivery.acknowledge({ ...decision, messageId: "older" });
      delivery.acknowledge({ ...decision, approved: false });
      throw new Error("response lost");
    });
    await expect(delivery.submit(decision, rejected)).resolves.toEqual({
      state: "unconfirmed",
      errorReported: false,
    });
    const interrupted = vi.fn(async () => {
      delivery.acknowledge(decision);
      delivery.reportTransportError();
      throw new Error("stream interrupted after admission");
    });
    await expect(delivery.submit(decision, interrupted)).resolves.toEqual({
      state: "recorded",
      decision,
    });
    await expect(delivery.submit(decision, interrupted)).resolves.toEqual({
      state: "recorded",
      decision,
    });
    expect(interrupted).toHaveBeenCalledOnce();
  });

  it("keeps a real SDK result and a sibling pending part when applying a receipt", () => {
    const completed = {
      type: "tool-book",
      toolCallId: decision.toolCallId,
      state: "output-available",
      approval: { id: decision.approvalId, approved: true },
      output: { ok: true },
    };
    const sibling = {
      type: "tool-book",
      toolCallId: "call-sibling",
      state: "approval-requested",
      approval: { id: "approval-sibling" },
    };
    expect(applyRecordedApproval([completed, sibling], decision)).toEqual([
      completed,
      sibling,
    ]);
  });
});
