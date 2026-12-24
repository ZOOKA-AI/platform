import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const path = join(
  process.cwd(),
  "lib/db/migrations/pending",
  "0085_conversation_memory_views"
);
const workspaceA = "11111111-1111-4111-8111-111111111111";
const workspaceB = "22222222-2222-4222-8222-222222222222";
const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const peer = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

it("exposes canonical chat sessions and messages to the scoped owner on PostgreSQL", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE zooka_runtime NOLOGIN;
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE TABLE public."Chat" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organizationId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "deletedAt" timestamp,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        title text NOT NULL,
        visibility text NOT NULL DEFAULT 'private'
      );
      CREATE TABLE public."Message_v2" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "chatId" uuid NOT NULL REFERENCES public."Chat"(id),
        role text NOT NULL,
        parts json NOT NULL,
        attachments json NOT NULL DEFAULT '[]',
        "createdAt" timestamp NOT NULL DEFAULT now()
      );

      ALTER TABLE public."Chat" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public."Message_v2" ENABLE ROW LEVEL SECURITY;
      -- Simulate broad underlying sharing and an additional underlying policy
      -- denial. The compatibility views still require the exact tenant and owner.
      CREATE POLICY chat_visibility ON public."Chat" FOR SELECT TO zooka_runtime
      USING (title <> 'rls-denied' AND (visibility = 'public' OR "organizationId"::text = current_setting('app.organization_id', true)));
      CREATE POLICY message_visibility ON public."Message_v2" FOR SELECT TO zooka_runtime
      USING (EXISTS (SELECT 1 FROM public."Chat" WHERE id = "Message_v2"."chatId"));
      GRANT SELECT ON public."Chat", public."Message_v2" TO zooka_runtime;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    `);

    for (const [workspace, userId, title, visibility, deleted] of [
      [workspaceA, owner, "owner", "private", false],
      [workspaceA, peer, "shared-by-peer", "public", false],
      [workspaceB, owner, "other-workspace", "public", false],
      [workspaceA, owner, "deleted", "public", true],
      [workspaceA, owner, "rls-denied", "public", false],
    ] as const) {
      const [chat] = (
        await db.query<{ id: string }>(
          `
        INSERT INTO public."Chat" ("organizationId", "userId", title, visibility, "deletedAt")
        VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN now() END) RETURNING id
      `,
          [workspace, userId, title, visibility, deleted]
        )
      ).rows;
      await db.query(
        `INSERT INTO public."Message_v2" ("chatId", role, parts) VALUES ($1, 'user', $2::json)`,
        [chat.id, JSON.stringify([{ type: "text", text: title }])]
      );
    }

    const up = readFileSync(`${path}.sql`, "utf8");
    await db.exec(up);
    await db.exec(up);

    await db.exec("SET ROLE zooka_runtime");
    expect(
      (await db.query("SELECT id FROM public.chat_sessions")).rows
    ).toEqual([]);
    expect(
      (await db.query("SELECT id FROM public.chat_messages")).rows
    ).toEqual([]);

    const setIdentity = (workspace: string, userId: string) =>
      db.query(
        "SELECT set_config('app.organization_id', $1, false), set_config('app.user_id', $2, false)",
        [workspace, userId]
      );
    const sessions = async () =>
      (await db.query("SELECT title FROM public.chat_sessions ORDER BY title"))
        .rows;
    const messages = async () =>
      (
        await db.query(
          "SELECT parts->0->>'text' AS text FROM public.chat_messages ORDER BY id"
        )
      ).rows;

    await setIdentity(workspaceA, owner);
    expect(await sessions()).toEqual([{ title: "owner" }]);
    expect(await messages()).toEqual([{ text: "owner" }]);
    expect(
      (await db.query("SELECT route_scope FROM public.chat_sessions")).rows
    ).toEqual([{ route_scope: "/" }]);
    expect(
      (await db.query("SELECT route_scope FROM public.chat_messages")).rows
    ).toEqual([{ route_scope: "/" }]);
    await expect(
      db.query("UPDATE public.chat_sessions SET title = 'modified'")
    ).rejects.toThrow(/permission denied/i);
    expect(
      (
        await db.query(`
      SELECT has_table_privilege('public.chat_messages', 'INSERT, UPDATE, DELETE') AS write
    `)
      ).rows
    ).toEqual([{ write: false }]);
    await expect(db.query("DELETE FROM public.chat_messages")).rejects.toThrow(
      /cannot delete from view/i
    );

    await setIdentity(workspaceA, peer);
    expect(await sessions()).toEqual([{ title: "shared-by-peer" }]);
    expect(await messages()).toEqual([{ text: "shared-by-peer" }]);

    await setIdentity(workspaceB, owner);
    expect(await sessions()).toEqual([{ title: "other-workspace" }]);
    expect(await messages()).toEqual([{ text: "other-workspace" }]);

    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`);
      await expect(
        db.query("SELECT id FROM public.chat_sessions")
      ).rejects.toThrow(/permission denied/i);
      await expect(
        db.query("SELECT id FROM public.chat_messages")
      ).rejects.toThrow(/permission denied/i);
    }
    await db.exec("RESET ROLE");
    await db.exec(readFileSync(`${path}.down.sql`, "utf8"));
    expect(
      (await db.query('SELECT count(*)::int AS count FROM public."Chat"')).rows
    ).toEqual([{ count: 5 }]);
    expect(
      (await db.query('SELECT count(*)::int AS count FROM public."Message_v2"'))
        .rows
    ).toEqual([{ count: 5 }]);
  } finally {
    await db.close();
  }
});
