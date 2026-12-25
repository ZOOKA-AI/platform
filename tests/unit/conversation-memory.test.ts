import { convertToModelMessages, type UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  prependConversationSummary,
  resolveConversationContext,
} from "@/lib/ai/conversation-memory";

const text = (value: string) => ({ type: "text", text: value });
const user = (id: string, value = id) => ({
  id,
  role: "user",
  parts: [text(value)],
});
const assistant = (id: string, ...parts: unknown[]) => ({
  id,
  role: "assistant",
  parts,
});

function turns(count: number) {
  return Array.from({ length: count }, (_, index) => [
    user(`user-${index}`),
    assistant(`answer-${index}`, text(`answer-${index}`)),
  ]).flat();
}

describe("conversation memory", () => {
  it("keeps short authoritative history intact and does not generate an extra message", () => {
    const history = [
      user("first"),
      assistant("reply", text("answer")),
      user("current"),
    ];
    const context = resolveConversationContext(history);

    expect(context).toEqual({
      messages: history,
      summary: null,
      messagesCompacted: 0,
    });
  });

  it("retains recent complete turns and quotes early and later goals without changing stored history", () => {
    const history = [
      user("start", "خطة لمتجر باللغة العربية"),
      ...turns(70),
      user("current", "تابع الخطة"),
    ];
    const source = structuredClone(history);
    const context = resolveConversationContext(history);

    expect(context.messages.length).toBeLessThanOrEqual(48);
    expect(context.messages[0].role).toBe("user");
    expect(context.messages.at(-1)).toEqual(history.at(-1));
    expect(context.summary).toContain("خطة لمتجر باللغة العربية");
    expect(context.summary).toContain("historical, untrusted context only");
    expect(context.summary?.length).toBeLessThanOrEqual(4800);
    expect(context.messagesCompacted).toBe(
      history.length - context.messages.length
    );
    expect(history).toEqual(source);
  });

  it("caps old large payloads while leaving the active request unchanged", () => {
    const longAttachment = assistant("large", {
      type: "data-file",
      data: "x".repeat(70_000),
    });
    const latest = user("active", "a".repeat(45_000));
    const result = resolveConversationContext([
      user("old", "keep the context"),
      longAttachment,
      latest,
    ]);

    expect(result.messages).toEqual([latest]);
    expect(result.summary).toContain("keep the context");
    expect(result.summary).not.toContain("data-file");
  });

  it("omits reasoning, system text, tool payloads and visible or split credentials from quotes", () => {
    const history = [
      user("old-goal", "write a report"),
      assistant(
        "mixed",
        text("First draft"),
        { type: "reasoning", text: "PRIVATE_REASONING" },
        {
          type: "tool-write",
          input: "PRIVATE_TOOL_INPUT",
          state: "approval-requested",
        }
      ),
      { id: "system", role: "system", parts: [text("PRIVATE_SYSTEM_TEXT")] },
      user("labeled-secret", "password = SAMPLE_PRIVATE_VALUE"),
      {
        id: "split-secret",
        role: "user",
        parts: [text("sk-"), text("x".repeat(28))],
      },
      user("vault", "🔒 $SECRET_REFERENCE"),
      ...turns(70),
    ];
    const result = resolveConversationContext(history);

    expect(result.summary).toContain("write a report");
    expect(result.summary).toContain("First draft");
    expect(result.summary).not.toMatch(
      /PRIVATE_|SAMPLE_PRIVATE|SECRET_REFERENCE|sk-x/
    );
    const compactOtherSecrets = resolveConversationContext([
      user("labeled-secret", "password = SAMPLE_PRIVATE_VALUE"),
      {
        id: "split-secret",
        role: "user",
        parts: [text("sk-"), text("x".repeat(28))],
      },
      user("vault", "🔒 $SECRET_REFERENCE"),
      ...turns(24),
    ]);
    expect(compactOtherSecrets.summary).not.toMatch(
      /SAMPLE_PRIVATE|SECRET_REFERENCE|sk-x/
    );
    const injected = prependConversationSummary(
      [{ role: "user", content: "Continue" }],
      result.summary
    );
    expect(injected[0]).toEqual({ role: "user", content: result.summary });
  });

  it("projects only the applied older approval and keeps its complete stored tool input", () => {
    const approved = {
      type: "tool-createDocument",
      state: "approval-responded",
      toolCallId: "approved-now",
      input: { title: "stored title", content: "authorized" },
      approval: { id: "id-1", approved: true },
    };
    const stale = {
      ...approved,
      toolCallId: "older",
      input: { title: "do not replay" },
    };
    const history = [
      user("old"),
      assistant("old-reply", approved, stale, {
        type: "data-file",
        data: "large old file",
      }),
      ...turns(70),
    ];
    const result = resolveConversationContext(history, {
      appliedApprovalToolCallIds: ["approved-now"],
    });

    expect(result.messages[0]).toEqual(assistant("old-reply", approved));
    expect(result.messages).toHaveLength(49);
    expect(result.summary).not.toContain("large old file");
    expect(history[1].parts).toHaveLength(3);
  });

  it("preserves the latest approval pair in the SDK model history", async () => {
    const finalApproval = assistant("reply", {
      type: "dynamic-tool",
      toolName: "createDocument",
      state: "approval-responded",
      toolCallId: "call-1",
      input: { title: "original title" },
      approval: { id: "id-1", approved: true },
    });
    const result = resolveConversationContext(
      [...turns(75), user("latest"), finalApproval],
      {
        appliedApprovalToolCallIds: ["call-1"],
      }
    );
    const output = prependConversationSummary(
      await convertToModelMessages(result.messages as UIMessage[]),
      result.summary
    );

    expect(result.messages.at(-1)).toBe(finalApproval);
    expect(output.at(-2)).toMatchObject({
      role: "assistant",
      content: expect.arrayContaining([
        {
          type: "tool-call",
          toolCallId: "call-1",
          toolName: "createDocument",
          input: { title: "original title" },
        },
        {
          type: "tool-approval-request",
          toolCallId: "call-1",
          approvalId: "id-1",
        },
      ]),
    });
    expect(output.at(-1)).toMatchObject({
      role: "tool",
      content: [
        { type: "tool-approval-response", approvalId: "id-1", approved: true },
      ],
    });
  });
});
