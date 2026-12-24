import { expect, test } from "vitest";
import {
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_LIMITS,
  accountExportFilename,
  buildAccountExport,
} from "@/lib/account/export";

const now = new Date("2026-11-30T00:00:00.000Z");

function input(
  overrides: Partial<Parameters<typeof buildAccountExport>[0]> = {}
) {
  return {
    user: {
      id: "u1",
      email: "owner@example.test",
      password: "$2b$10$hash",
      emailVerifiedAt: null,
      createdAt: "2026-11-01",
    },
    memberships: [
      {
        organizationId: "o1",
        organizationName: "WS",
        role: "owner",
        createdAt: "x",
        encryptedTokens: "secret",
      },
    ],
    chats: [
      {
        id: "c1",
        title: "Mine",
        organizationId: "o1",
        userId: "u1",
        visibility: "private",
        createdAt: "x",
      },
    ],
    messages: [
      {
        id: "m1",
        chatId: "c1",
        role: "user",
        parts: [{ type: "text", text: "hi" }],
        attachments: [],
        createdAt: "x",
      },
      {
        id: "m2",
        chatId: "someone-elses-chat",
        role: "user",
        parts: [],
        attachments: [],
        createdAt: "x",
      },
    ],
    documents: [],
    usageEvents: [],
    memories: [],
    ...overrides,
  };
}

test("the export never carries the password hash or unlisted columns", () => {
  const out = buildAccountExport(input(), now);
  const text = JSON.stringify(out);
  expect(out.format).toBe(ACCOUNT_EXPORT_FORMAT);
  expect(out.account).toEqual({
    id: "u1",
    email: "owner@example.test",
    emailVerifiedAt: null,
    createdAt: "2026-11-01",
  });
  expect(text).not.toContain("$2b$10$hash");
  expect(text).not.toContain("encryptedTokens");
  expect(text).not.toContain('"secret"');
  expect(out.generatedAt).toBe("2026-11-30T00:00:00.000Z");
});

test("a message outside the user's own chats is dropped", () => {
  const out = buildAccountExport(input(), now);
  expect(out.messages.map((m) => m.id)).toEqual(["m1"]);
  expect(out.truncated.messages).toBe(false);
});

test("the extra row past a limit marks the section truncated", () => {
  const chats = Array.from(
    { length: ACCOUNT_EXPORT_LIMITS.chats + 1 },
    (_, i) => ({
      id: `c${i}`,
      title: "t",
      createdAt: "x",
    })
  );
  const out = buildAccountExport(input({ chats, messages: [] }), now);
  expect(out.chats).toHaveLength(ACCOUNT_EXPORT_LIMITS.chats);
  expect(out.truncated.chats).toBe(true);
  expect(out.truncated.documents).toBe(false);
});

test("messages of a chat cut by the chat limit are not exported", () => {
  const chats = Array.from(
    { length: ACCOUNT_EXPORT_LIMITS.chats + 1 },
    (_, i) => ({ id: `c${i}` })
  );
  const messages = [{ id: "late", chatId: `c${ACCOUNT_EXPORT_LIMITS.chats}` }];
  const out = buildAccountExport(input({ chats, messages }), now);
  expect(out.messages).toEqual([]);
});

test("the download name is dated and safe for a header", () => {
  expect(accountExportFilename(now)).toBe(
    "zooka-account-export-2026-11-30.json"
  );
});
