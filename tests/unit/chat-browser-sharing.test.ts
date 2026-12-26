import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { updateChatVisibility } from "@/app/(chat)/actions";
import { getChatById, getChatsByOrganizationId } from "@/lib/db/queries";
import { runWithCommanderDb } from "@/lib/db/tenant-context";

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
    create table "Message_v2" ("chatId" uuid, parts json, id uuid default gen_random_uuid());
    create table "BrowserEvent" ("organizationId" varchar(64), kind text, detail jsonb, id uuid default gen_random_uuid());
    insert into "Chat" (id, "organizationId", "userId", title, visibility)
      values ('${id}', '${organizationId}', '${owner}', 'Sensitive title', 'private');
  `);
});
afterAll(() => pg.close());
beforeEach(async () => {
  actor = owner;
  await pg.exec(
    `truncate "BrowserEvent", "Message_v2"; update "Chat" set visibility = 'private'`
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
  null,
])(
  "keeps browser activity private on publish and on legacy public reads (%j)",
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
      await updateChatVisibility({ chatId: id, visibility: "public" });
      expect((await history(owner)).chats[0].visibility).toBe("private");
      await pg.exec(`update "Chat" set visibility = 'public'`);
      expect((await getChatById({ id, organizationId }))?.visibility).toBe(
        "private"
      );
      expect((await history(peer)).chats).toEqual([]);
      await expect(history(peer, id)).rejects.toThrow();
      expect((await history(owner)).chats).toHaveLength(1);
      await updateChatVisibility({ chatId: id, visibility: "private" });
      expect((await history(owner)).chats[0].visibility).toBe("private");
    });
  }
);

it("only lets the owner share a regular chat", async () => {
  await pg.query('insert into "Message_v2" values ($1, $2)', [
    id,
    JSON.stringify([{ type: "text", text: "tool-browserRead" }]),
  ]);
  await runWithCommanderDb(database, async () => {
    actor = peer;
    await updateChatVisibility({ chatId: id, visibility: "public" });
    expect((await history(peer)).chats).toEqual([]);
    actor = owner;
    await updateChatVisibility({ chatId: id, visibility: "public" });
    expect((await history(peer)).chats).toHaveLength(1);
    expect((await getChatById({ id, organizationId }))?.visibility).toBe(
      "public"
    );
  });
});
