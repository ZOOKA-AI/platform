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

it("resumes only the currently claimed ID on the real AI SDK and preserves canonical input", async () => {
  const old = {
    ...requested,
    toolCallId: "call-old",
    state: "approval-responded",
    approval: { id: "approval-old", approved: true },
  };
  const conversation = [assistant([old, requested])];
  const plan = planChatApproval(conversation, decision);
  if (plan.state !== "ready") {
    throw new Error("missing test decision");
  }
  const parts = closeHistoricalApprovalParts(conversation[0].parts);
  parts[plan.index] = plan.resume;
  const uiMessages = [
    {
      id: "user-1",
      role: "user",
      parts: [{ type: "text", text: "Confirm the scoped task." }],
    },
    { id: messageId, role: "assistant", parts },
  ] as UIMessage[];
  const execute = vi.fn(async (_input: { title: string }) => ({ ok: true }));
  const finish = {
    type: "finish" as const,
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  };
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [finish] }),
    }),
  });
  const result = streamText({
    model,
    messages: await convertToModelMessages(uiMessages),
    tools: {
      confirm: tool({
        inputSchema: z.object({ title: z.string() }),
        needsApproval: true,
        execute,
      }),
    },
  });
  await result.text;
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0][0]).toEqual(requested.input);
});
