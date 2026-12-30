import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  deleteTrailingMessages,
  readChatVisibility,
  updateChatVisibility,
} from "@/app/(chat)/actions";
import { ToolExecutionCard } from "@/components/agent/tool-execution-card";
import {
  claimToolApproval,
  deleteAllChatsByOrganizationId,
  deleteChatById,
  getChatById,
  getChatsByOrganizationId,
  getMessagesByChatId,
  saveMessages,
  updateMessage,
} from "@/lib/db/queries";
import { runWithCommanderDb } from "@/lib/db/tenant-context";

vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ lang: "en" }),
}));
vi.mock("@/lib/db/pool-lifecycle", () => ({
  attachPostgresPool: () => ({}),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/date-params", () => ({ drizzleDateSafe: () => ({}) }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantAction: (fn: unknown) => fn,
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({ organizationId, user: { id: actor } }),
}));

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const owner = "11111111-1111-4111-8111-111111111111";
const peer = "22222222-2222-4222-8222-222222222222";
const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const pg = new PGlite();
const database = drizzle(pg);
let actor = owner;

beforeAll(async () => {
  await pg.exec(`
    create table "Chat" (id uuid primary key, "organizationId" uuid, "userId" uuid,
      title text, visibility text, "createdAt" timestamp default now(), "deletedAt" timestamp);
    create table "Message_v2" ("chatId" uuid, parts json, id uuid primary key default gen_random_uuid(),
      role text default 'assistant', attachments json default '[]', "createdAt" timestamp default now());
    create table "Stream" ("chatId" uuid);
    create table "Vote_v2" ("chatId" uuid, "messageId" uuid);
    create table "BrowserEvent" ("organizationId" varchar(64), kind text, detail jsonb, id uuid default gen_random_uuid());
    insert into "Chat" (id, "organizationId", "userId", title, visibility)
      values ('${id}', '${organizationId}', '${owner}', 'Sensitive title', 'private');
  `);
});
afterAll(() => pg.close());
beforeEach(async () => {
  actor = owner;
  await pg.exec(
    `truncate "BrowserEvent", "Message_v2", "Vote_v2"; update "Chat" set visibility = 'private', "deletedAt" = null`
  );
});

function history(userId: string, endingBefore: string | null = null) {
  return getChatsByOrganizationId({
    organizationId,
    userId,
    limit: 10,
    startingAfter: null,
    endingBefore,
  });
}

it.each([
  { type: "tool-browserRead", state: "output-available" },
  { type: "tool-browserType", state: "approval-requested" },
  { type: "dynamic-tool", toolName: "browserNavigate" },
  {
    type: "tool-runCode",
    state: "output-available",
    output: { files: [{ name: "private.txt" }] },
  },
  { type: "tool-runCode", state: "approval-requested" },
  { type: "dynamic-tool", toolName: "runCode" },
  null,
])(
  "keeps sensitive tools private on publish and on legacy public reads (%j)",
  async (part) => {
    if (part) {
      await pg.query('insert into "Message_v2" values ($1, $2)', [
        id,
        JSON.stringify([part]),
      ]);
    } else {
      await pg.query(
        `insert into "BrowserEvent" values ($1, 'chat_bound', $2)`,
        [organizationId, JSON.stringify({ chatId: id })]
      );
    }
    await runWithCommanderDb(database, async () => {
      expect(
        await updateChatVisibility({ chatId: id, visibility: "public" })
      ).toBe("private");
      expect((await history(owner)).chats[0].visibility).toBe("private");
      await pg.exec(`update "Chat" set visibility = 'public'`);
      expect((await getChatById({ id, organizationId }))?.visibility).toBe(
        "private"
      );
      expect((await history(peer)).chats).toEqual([]);
      await expect(history(peer, id)).rejects.toThrow();
      expect((await history(owner)).chats[0].visibility).toBe("private");
      expect(await readChatVisibility(id)).toBe("private");
      actor = peer;
      expect(await readChatVisibility(id)).toBeNull();
      actor = owner;
      if (part) {
        actor = peer;
        expect(await getMessagesByChatId({ id, organizationId })).toEqual([]);
        actor = owner;
        expect(await getMessagesByChatId({ id, organizationId })).toMatchObject(
          [{ parts: [part] }]
        );
      }
      expect(
        await updateChatVisibility({ chatId: id, visibility: "private" })
      ).toBe("private");
      expect((await history(owner)).chats[0].visibility).toBe("private");
    });
  }
);

it("only lets the owner share a regular chat", async () => {
  await pg.query('insert into "Message_v2" values ($1, $2)', [
    id,
    JSON.stringify([
      { type: "text", text: "tool-browserRead and tool-runCode" },
    ]),
  ]);
  await runWithCommanderDb(database, async () => {
    actor = peer;
    expect(
      await updateChatVisibility({ chatId: id, visibility: "public" })
    ).toBeNull();
    expect((await history(peer)).chats).toEqual([]);
    actor = owner;
    expect(
      await updateChatVisibility({ chatId: id, visibility: "public" })
    ).toBe("public");
    expect((await history(peer)).chats).toHaveLength(1);
    expect((await getChatById({ id, organizationId }))?.visibility).toBe(
      "public"
    );
  });
});

const messageId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const text = [{ type: "text", text: "Remaining conversation" }];
const code = [{ type: "tool-runCode", state: "approval-requested" }];
const browser = [{ type: "dynamic-tool", toolName: "browserRead" }];

function messageRow(parts: unknown[]) {
  return {
    id: messageId,
    chatId: id,
    role: "assistant",
    parts,
    attachments: [],
    createdAt: new Date(),
  };
}

async function storedVisibility() {
  const result = await pg.query<{ visibility: string }>(
    'select visibility from "Chat" where id = $1',
    [id]
  );
  return result.rows[0].visibility;
}

it.each(["save and edit", "upsert", "versioned edit", "approval", "truncate"])(
  "keeps a public chat private when it loses its last runCode part via %s",
  async (operation) => {
    await runWithCommanderDb(database, async () => {
      await updateChatVisibility({ chatId: id, visibility: "public" });
      actor = peer;
      expect((await getChatById({ id, organizationId }))?.visibility).toBe(
        "public"
      );
      actor = owner;
      if (operation === "save and edit") {
        await saveMessages({
          organizationId,
          messages: [
            messageRow([
              {
                type: "tool-runCode",
                state: "output-available",
                output: { stdout: "private" },
              },
            ]),
          ],
        });
        expect(await storedVisibility()).toBe("private");
      } else {
        // Historical rows only became private at read time.
        await pg.query(
          'insert into "Message_v2" ("chatId", parts, id) values ($1, $2, $3)',
          [id, JSON.stringify(code), messageId]
        );
      }
      actor = peer;
      expect(await getMessagesByChatId({ id, organizationId })).toEqual([]);
      actor = owner;
      const [row] = await getMessagesByChatId({ id, organizationId });
      if (operation === "upsert" || operation === "save and edit") {
        await saveMessages({ organizationId, messages: [messageRow(text)] });
      } else if (operation === "versioned edit") {
        expect(
          await updateMessage({
            id: messageId,
            parts: text,
            expectedVersion: row.rowVersion,
            organizationId,
          })
        ).toBe(true);
      } else if (operation === "approval") {
        const claim = {
          chatId: id,
          messageId,
          organizationId,
          expected: code,
          claimed: text,
        };
        expect(await claimToolApproval({ ...claim, userId: peer })).toBe(false);
        expect(await claimToolApproval({ ...claim, userId: owner })).toBe(true);
      } else {
        await pg.query(
          `insert into "Message_v2" ("chatId", parts, "createdAt") values ($1, $2, '2000-01-01')`,
          [id, JSON.stringify(text)]
        );
        actor = peer;
        await deleteTrailingMessages({ id: messageId });
        expect(await storedVisibility()).toBe("public");
        actor = owner;
        await deleteTrailingMessages({ id: messageId });
      }
      expect(await storedVisibility()).toBe("private");
      actor = peer;
      expect((await history(peer)).chats).toEqual([]);
      expect(await getMessagesByChatId({ id, organizationId })).toEqual([]);
      expect(
        await updateChatVisibility({ chatId: id, visibility: "public" })
      ).toBeNull();
      actor = owner;
      expect(
        await updateChatVisibility({ chatId: id, visibility: "public" })
      ).toBe("public");
      expect((await history(peer)).chats).toHaveLength(1);
      actor = peer;
      expect(await getMessagesByChatId({ id, organizationId })).toMatchObject([
        { parts: text },
      ]);
    });
  }
);

it("persists privacy on a versioned browser update and ignores a stale edit", async () => {
  await runWithCommanderDb(database, async () => {
    await updateChatVisibility({ chatId: id, visibility: "public" });
    await saveMessages({ organizationId, messages: [messageRow(text)] });
    expect(await storedVisibility()).toBe("public");
    const [row] = await getMessagesByChatId({ id, organizationId });
    const edit = {
      id: messageId,
      organizationId,
      expectedVersion: row.rowVersion,
    };
    expect(await updateMessage({ ...edit, parts: browser })).toBe(true);
    expect(await storedVisibility()).toBe("private");
    expect(await updateMessage({ ...edit, parts: text })).toBe(false);
    expect(
      await updateChatVisibility({ chatId: id, visibility: "public" })
    ).toBe("private");
  });
});

it("rolls back the tool write when private visibility cannot be persisted", async () => {
  await pg.exec(`update "Chat" set visibility = 'public';
    alter table "Chat" add constraint simulate_failure check (visibility = 'public')`);
  try {
    await expect(
      runWithCommanderDb(database, () =>
        saveMessages({ organizationId, messages: [messageRow(browser)] })
      )
    ).rejects.toThrow();
    expect((await pg.query('select id from "Message_v2"')).rows).toEqual([]);
    expect(await storedVisibility()).toBe("public");
  } finally {
    await pg.exec('alter table "Chat" drop constraint simulate_failure');
  }
});

it("only makes an insert-once turn private when sensitive parts were actually stored", async () => {
  await runWithCommanderDb(database, async () => {
    await updateChatVisibility({ chatId: id, visibility: "public" });
    const insert = (parts: unknown[], key = messageId) =>
      saveMessages({
        organizationId,
        insertOnce: true,
        messages: [{ ...messageRow(parts), role: "user", id: key }],
      });
    expect(await insert(text)).toBe(true);
    expect(await insert(code)).toBe(false);
    expect(await storedVisibility()).toBe("public");
    expect(await insert(browser, crypto.randomUUID())).toBe(true);
    expect(await storedVisibility()).toBe("private");
  });
});

it("keeps legacy tool messages in place if deleting their chat fails", async () => {
  await pg.exec(`update "Chat" set visibility = 'public';
    create table "KeepChat" (id uuid references "Chat"(id));
    insert into "KeepChat" select id from "Chat"`);
  try {
    await pg.query('insert into "Message_v2" values ($1, $2)', [
      id,
      JSON.stringify(code),
    ]);
    await runWithCommanderDb(database, async () => {
      await expect(
        deleteAllChatsByOrganizationId({ organizationId })
      ).rejects.toThrow();
      expect((await history(peer)).chats).toEqual([]);
      expect(await getMessagesByChatId({ id, organizationId })).toHaveLength(1);
    });
  } finally {
    await pg.exec('drop table "KeepChat"');
  }
});

it("preserves legacy browser privacy on soft deletion", async () => {
  await pg.exec(`update "Chat" set visibility = 'public'`);
  await pg.query('insert into "Message_v2" values ($1, $2)', [
    id,
    JSON.stringify(browser),
  ]);
  await runWithCommanderDb(database, () =>
    deleteChatById({ id, organizationId })
  );
  expect(await storedVisibility()).toBe("private");
});

it("checks private message reads against the tenant transaction's viewer", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  try {
    await database.transaction(async (tx) =>
      runWithCommanderDb(tx, async () => {
        await tx.execute(sql`select set_config('app.user_id', ${owner}, true)`);
        await saveMessages({ organizationId, messages: [messageRow(text)] });
        expect(await getMessagesByChatId({ id, organizationId })).toHaveLength(
          1
        );
        await tx.execute(sql`select set_config('app.user_id', ${peer}, true)`);
        expect(await getMessagesByChatId({ id, organizationId })).toEqual([]);
      })
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it("hides runCode approval details in read-only views", () => {
  const render = (isReadonly: boolean) =>
    renderToStaticMarkup(
      createElement(ToolExecutionCard, {
        chatId: id,
        part: {
          type: "tool-runCode",
          toolCallId: "run",
          state: "approval-requested",
          approval: { id: "approval" },
          input: { code: "print(123)" },
        },
        addToolApprovalResponse: vi.fn(),
        isReadonly,
      })
    );
  expect(render(false)).toContain("print(123)");
  expect(render(true)).not.toContain("print(123)");
  expect(render(true)).not.toContain("run-code-approval");
});
