import { PGlite } from "@electric-sql/pglite";
import {
  convertToModelMessages,
  simulateReadableStream,
  streamText,
  tool,
  type UIMessage,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import {
  closeHistoricalApprovalParts,
  planChatApproval,
} from "@/lib/ai/chat-approval-decision";
import {
  type ChatApprovalTransition,
  chatApprovalTransition,
} from "@/lib/db/chat-approval-transition";

const organization = "11111111-1111-4111-8111-111111111111";
const otherOrganization = "22222222-2222-4222-8222-222222222222";
const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherUser = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const chatId = "33333333-3333-4333-8333-333333333333";
const messageId = "44444444-4444-4444-8444-444444444444";
const requested = {
  type: "tool-confirm",
  state: "approval-requested",
  toolCallId: "call-new",
  approval: { id: "approval-new" },
  input: { title: "Authoritative input" },
};
const decision = {
  messageId,
  toolCallId: requested.toolCallId,
  approvalId: requested.approval.id,
  approved: true,
};
const assistant = (parts: unknown[]) => ({
  id: messageId,
  role: "assistant",
  parts,
  createdAt: new Date(),
});

it("persists one scoped decision under concurrent submissions and keeps independent message parts", async () => {
  const db = new PGlite();
  const dialect = new PgDialect();
  const change = async (args: ChatApprovalTransition) => {
    const query = dialect.sqlToQuery(chatApprovalTransition(args));
    return (await db.query<{ parts: unknown[] }>(query.sql, query.params)).rows;
  };
  try {
    await db.exec(`
      CREATE TABLE "Chat" (
        id uuid PRIMARY KEY, "organizationId" uuid NOT NULL, "userId" uuid NOT NULL, "deletedAt" timestamp
      );
      CREATE TABLE "Message_v2" (
        id uuid PRIMARY KEY, "chatId" uuid NOT NULL REFERENCES "Chat"(id),
        role text NOT NULL, parts json NOT NULL, "createdAt" timestamp NOT NULL
      );
    `);
    const otherPart = { type: "text", text: "Message already stored" };
    await db.query('INSERT INTO "Chat" VALUES ($1, $2, $3, NULL)', [
      chatId,
      organization,
      owner,
    ]);
    await db.query(
      "INSERT INTO \"Message_v2\" VALUES ($1, $2, 'assistant', $3, now())",
      [messageId, chatId, JSON.stringify([otherPart, requested])]
    );
    const target = assistant([otherPart, requested]);
    const accept = planChatApproval([target], decision);
    const deny = planChatApproval([target], { ...decision, approved: false });
    if (accept.state !== "ready" || deny.state !== "ready") {
      throw new Error("missing test decision");
    }
    const args = {
      chatId,
      messageId,
      organizationId: organization,
      userId: owner,
      index: accept.index,
      expected: accept.original,
      next: accept.stored,
      requireLatest: true,
    };
    expect(
      await change({ ...args, organizationId: otherOrganization })
    ).toEqual([]);
    expect(await change({ ...args, userId: otherUser })).toEqual([]);
    const attempts = await Promise.all([
      change(args),
      change({ ...args, next: deny.stored }),
      change(args),
    ]);
    expect(attempts.filter((rows) => rows.length)).toHaveLength(1);
    const [winner] = attempts.flat();
    expect(winner.parts[0]).toEqual(otherPart);
    expect(winner.parts[1]).toMatchObject({
      approval: { id: decision.approvalId },
    });
    expect(await change(args)).toEqual([]);

    const after = { type: "text", text: "Newer conversation" };
    await db.query(
      "INSERT INTO \"Message_v2\" VALUES (gen_random_uuid(), $1, 'user', $2, now() + interval '1 second')",
      [chatId, JSON.stringify([after])]
    );
    const terminal = {
      ...accept.resume,
      state: "output-available",
      output: { ok: true },
    };
    expect(
      await change({ ...args, expected: winner.parts[1], next: terminal })
    ).toEqual([]);
    const suffix = { type: "text", text: "Verified result" };
    const result = await change({
      ...args,
      expected: winner.parts[1],
      next: terminal,
      append: [suffix],
      requireLatest: false,
    });
    expect(result).toEqual([{ parts: [otherPart, terminal, suffix] }]);
  } finally {
    await db.close();
  }
});

const sibling = {
  ...requested,
  type: "dynamic-tool",
  toolName: "confirm",
  toolCallId: "call-sibling",
  approval: { id: "approval-sibling" },
  input: { title: "Sibling action" },
};
const earlier = {
  ...requested,
  toolCallId: "earlier",
  approval: { id: "approval-earlier" },
  input: { title: "Earlier action" },
};
const text = (content: string) => ({ type: "text", text: content });
const start = { type: "step-start" };

async function runSdk(messages: UIMessage[]) {
  const execute = vi.fn(async (_input: { title: string }) => ({ ok: true }));
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "answer" },
          { type: "text-delta", id: "answer", delta: "fixture answer" },
          { type: "text-end", id: "answer" },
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
  });
  const modelMessages = await convertToModelMessages(messages);
  const errors: unknown[] = [];
  const result = streamText({
    model,
    messages: modelMessages,
    tools: {
      confirm: tool({
        inputSchema: z.object({ title: z.string() }),
        needsApproval: true,
        execute,
      }),
    },
    onError: ({ error }) => {
      errors.push(error);
    },
  });
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  expect(await result.text).toBe("fixture answer");
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  expect(errors).toEqual([]);
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  expect(model.doStreamCalls).toHaveLength(1);
  return { execute, modelMessages };
}

it("allows a normal follow-up past unanswered proposals without executing or recording a decision", async () => {
  const stored = [assistant([start, requested, sibling])];
  const original = structuredClone(stored);
  const projected = closeHistoricalApprovalParts(stored[0].parts);
  const { execute, modelMessages } = await runSdk([
    { id: "user", role: "user", parts: [text("Prepare both")] },
    { ...stored[0], parts: projected },
    { id: "follow-up", role: "user", parts: [text("Answer another question")] },
  ] as UIMessage[]);
  expect(execute).not.toHaveBeenCalled();
  expect(JSON.stringify(modelMessages)).not.toContain("tool-approval-response");
  const results = modelMessages.flatMap((m) =>
    m.role === "tool"
      ? m.content
          .filter((p) => p.type === "tool-result")
          .map((p) => p.toolCallId)
      : []
  );
  expect(results).toEqual([requested.toolCallId, sibling.toolCallId]);
  expect(stored).toEqual(original);
  for (const approved of [true, false]) {
    const later = {
      id: "follow-up",
      role: "user",
      parts: [text("Answer another question")],
      createdAt: new Date(),
    };
    expect(
      planChatApproval([...stored, later], { ...decision, approved }).state
    ).toBe("invalid");
  }
});

it.each([true, false])(
  "processes exactly the selected pending sibling from an earlier SDK step (approved=%s)",
  async (approved) => {
    const completed = {
      ...earlier,
      state: "output-available",
      approval: { ...earlier.approval, approved: true },
      output: { ok: true },
    };
    const oldRow = {
      ...assistant([
        {
          ...earlier,
          toolCallId: "old-approved-call",
          state: "approval-responded",
          approval: { id: "old-approved-id", approved: true },
        },
      ]),
      id: "older-assistant",
    };
    const row = assistant([
      start,
      completed,
      requested,
      sibling,
      start,
      text("Waiting for the next decision."),
    ]);
    const original = structuredClone(row);
    const plan = planChatApproval([oldRow, row], { ...decision, approved });
    if (plan.state !== "ready") {
      throw new Error("missing decision");
    }
    const currentParts = row.parts.map((p, i) =>
      i === plan.index ? plan.resume : p
    );
    const projected = closeHistoricalApprovalParts(currentParts, plan.index);
    const { execute, modelMessages } = await runSdk([
      { id: "user-1", role: "user", parts: [text("First request")] },
      { ...oldRow, parts: closeHistoricalApprovalParts(oldRow.parts) },
      { id: "user-2", role: "user", parts: [text("Next request")] },
      { ...row, parts: projected },
    ] as UIMessage[]);
    expect(row).toEqual(original);
    expect(modelMessages.at(-1)).toMatchObject({
      role: "tool",
      content: [
        {
          type: "tool-approval-response",
          approvalId: decision.approvalId,
          approved,
        },
      ],
    });
    expect(execute).toHaveBeenCalledTimes(approved ? 1 : 0);
    if (approved) {
      expect(execute.mock.calls[0][0]).toEqual(requested.input);
    }
    expect(
      planChatApproval([oldRow, row], {
        ...decision,
        toolCallId: sibling.toolCallId,
        approvalId: sibling.approval.id,
      }).state
    ).toBe("ready");
  }
);
