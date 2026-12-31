import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  isPublicChatTool,
  lockChatForPrivateSources,
} from "@/lib/db/private-chat";
import {
  getMessagesByChatId,
  updateChatVisibilityById,
} from "@/lib/db/queries";
import { TENANT_USER_SETTING } from "@/lib/db/tenant";
import { runWithCommanderDb } from "@/lib/db/tenant-context";
import { requireTestValue } from "@/tests/helpers/require-test-value";

const migration = readFileSync(
  "lib/db/migrations/pending/0088_private_chat_sources.sql",
  "utf8"
);
const schema = `CREATE TABLE "Chat" (id uuid PRIMARY KEY, "organizationId" uuid, "userId" uuid,
  "deletedAt" timestamp, visibility text NOT NULL);
  CREATE TABLE "Message_v2" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "chatId" uuid,
  role text DEFAULT 'assistant', parts json, attachments json DEFAULT '[]', "createdAt" timestamp DEFAULT now());
  CREATE TABLE "BrowserEvent" ("organizationId" varchar(64), kind text, detail jsonb);`;

describe("sharing policy for stored conversation parts", () => {
  const pg = new PGlite();
  const old = randomUUID();
  beforeAll(async () => {
    await pg.exec(schema);
    await pg.query(`INSERT INTO "Chat" (id,visibility) VALUES ($1,'public')`, [
      old,
    ]);
    await pg.query(
      `INSERT INTO "Message_v2" ("chatId",parts) VALUES ($1,$2::json)`,
      [
        old,
        JSON.stringify([
          {
            type: "tool-search_knowledge_base",
            output: { excerpt: "synthetic private text" },
          },
        ]),
      ]
    );
    await pg.exec(migration);
    await pg.exec(migration);
  }, 60_000);
  afterAll(() => pg.close());
  it("reconciles previously public sensitive answers and preserves the lock when history is edited", async () => {
    expect(
      (
        await pg.query(
          'SELECT visibility,"privateSources" FROM "Chat" WHERE id=$1',
          [old]
        )
      ).rows
    ).toEqual([{ visibility: "private", privateSources: true }]);
    await pg.query('DELETE FROM "Message_v2" WHERE "chatId"=$1', [old]);
    await expect(
      pg.query("UPDATE \"Chat\" SET visibility='public' WHERE id=$1", [old])
    ).rejects.toThrow("private_chat_required");
    await expect(
      pg.query('UPDATE "Chat" SET "privateSources"=false WHERE id=$1', [old])
    ).rejects.toThrow("private_chat_required");
  });
  it("covers files, dynamic and legacy MCP, workflows and run reports without hiding a weather chat", async () => {
    const classify = async (parts: unknown[], attachments: unknown[] = []) =>
      (
        await pg.query<{ required: boolean }>(
          "SELECT public.chat_parts_need_privacy($1::jsonb,$2::jsonb) AS required",
          [JSON.stringify(parts), JSON.stringify(attachments)]
        )
      ).rows[0].required;
    for (const name of [
      "mcp_client",
      "query_supabase_records",
      "trigger_n8n_workflow",
      "search_knowledge_base",
      "create_or_update_booking",
      "unknown_tool",
      "getWeather",
      "readUrl",
      "showTaskProgress",
      "searchWeb",
      "listConnectorMatrix",
    ]) {
      for (const part of [
        { type: `tool-${name}` },
        { type: "dynamic-tool", toolName: name },
        { type: "tool-invocation", toolInvocation: { toolName: name } },
        { type: "data-run-report", data: { executions: [{ tool: name }] } },
      ]) {
        expect(await classify([part])).toBe(!isPublicChatTool(name));
      }
    }
    expect(await classify([{ type: "file" }])).toBe(true);
    expect(
      await classify([
        { type: "text", text: "Saved at /api/workspace/knowledge/sample" },
      ])
    ).toBe(true);
    expect(await classify([], [{ url: "/api/files/example" }])).toBe(true);
    expect(await classify([{ type: "text", text: "public content" }])).toBe(
      false
    );
  });
  it("refuses a stale final write to a public conversation", async () => {
    const id = randomUUID();
    await pg.query(`INSERT INTO "Chat" (id,visibility) VALUES ($1,'public')`, [
      id,
    ]);
    await expect(
      pg.query(
        `INSERT INTO "Message_v2" ("chatId",parts) VALUES ($1,$2::json)`,
        [id, JSON.stringify([{ type: "dynamic-tool", toolName: "mcp_client" }])]
      )
    ).rejects.toThrow("private_chat_required");
    expect(
      (await pg.query('SELECT id FROM "Message_v2" WHERE "chatId"=$1', [id]))
        .rows
    ).toEqual([]);
  });
});

const adminUrl = process.env.ZOOKA_TEST_PG_ADMIN;
describe.skipIf(!adminUrl)("concurrent PostgreSQL sharing admissions", () => {
  const org = randomUUID(),
    owner = randomUUID(),
    peer = randomUUID();
  const database = `privacy_race_${randomUUID().replaceAll("-", "")}`;
  let root: postgres.Sql, client: postgres.Sql, observer: postgres.Sql;
  beforeAll(async () => {
    const address = new URL(requireTestValue(adminUrl));
    if (!["localhost", "127.0.0.1", "[::1]"].includes(address.hostname)) {
      throw new Error("disposable local PostgreSQL required");
    }
    root = postgres(address.toString(), { max: 1, onnotice: () => undefined });
    await root.unsafe(`CREATE DATABASE ${database}`);
    address.pathname = `/${database}`;
    client = postgres(address.toString(), {
      max: 2,
      onnotice: () => undefined,
    });
    observer = postgres(address.toString(), { max: 1 });
    await client.unsafe(schema);
    const setup = await client.reserve();
    try {
      await setup.unsafe(migration);
    } finally {
      setup.release();
    }
  }, 60_000);
  afterAll(async () => {
    await observer?.end();
    await client?.end();
    if (root) {
      await root.unsafe(`DROP DATABASE IF EXISTS ${database}`);
      await root.end();
    }
  });
  for (const first of ["privacy", "sharing"] as const) {
    it(`makes the losing operation observe the committed ${first} decision`, {
      timeout: 60_000,
    }, async () => {
      const id = randomUUID();
      await client`INSERT INTO "Chat"(id,"organizationId","userId",visibility) VALUES(${id},${org},${owner},'private')`;
      const mark = () => lockChatForPrivateSources(id, org, owner);
      const share = async () =>
        (await updateChatVisibilityById({
          chatId: id,
          organizationId: org,
          userId: owner,
          visibility: "public",
        })) === "public";
      const winner = first === "privacy" ? mark : share,
        loser = first === "privacy" ? share : mark;
      let announce!: () => void, release!: () => void;
      const locked = new Promise<void>((r) => {
        announce = r;
      });
      const proceed = new Promise<void>((r) => {
        release = r;
      });
      let holderPid: number | undefined;
      const holding = drizzle(client).transaction(async (tx) =>
        runWithCommanderDb(tx, async () => {
          const [backend] = await tx.execute<{ pid: number }>(
            sql`SELECT pg_backend_pid() AS pid`
          );
          holderPid = backend.pid;
          const ok = await winner();
          announce();
          await proceed;
          return ok;
        })
      );
      await Promise.race([locked, holding]);
      let announceWaiter!: (pid: number) => void;
      const waiterReady = new Promise<number>((resolve) => {
        announceWaiter = resolve;
      });
      const waiting = drizzle(client).transaction(async (tx) => {
        const [backend] = await tx.execute<{ pid: number }>(
          sql`SELECT pg_backend_pid() AS pid`
        );
        announceWaiter(backend.pid);
        return runWithCommanderDb(tx, loser);
      });
      const earlyFinish = waiting.then(() => {
        throw new Error(
          "The second transaction finished before the lock was released"
        );
      });
      try {
        // Observe the two named backends without borrowing a connection from
        // the transaction pool or counting unrelated PostgreSQL locks.
        const waitingPid = await Promise.race([waiterReady, earlyFinish]);
        await Promise.race([
          expect
            .poll(
              async () => {
                const [row] = await observer<{ blockers: number[] }[]>`
                SELECT pg_blocking_pids(${waitingPid}) AS blockers`;
                return row.blockers;
              },
              { timeout: 15_000 }
            )
            .toContain(requireTestValue(holderPid)),
          earlyFinish,
        ]);
      } finally {
        release();
      }
      expect(await holding).toBe(true);
      expect(await waiting).toBe(false);
      if (first === "privacy") {
        await client`INSERT INTO "Message_v2" ("chatId",parts) VALUES (${id},${JSON.stringify([{ type: "tool-mcp_client", output: "private" }])}::json)`;
        const read = (viewerId: string) =>
          drizzle(client).transaction(async (tx) => {
            await tx.execute(
              sql`select set_config(${TENANT_USER_SETTING}, ${viewerId}, true)`
            );
            return runWithCommanderDb(tx, () =>
              getMessagesByChatId({ id, organizationId: org, viewerId })
            );
          });
        vi.stubEnv("TENANT_RLS_ENABLED", "on");
        try {
          expect(await read(peer)).toEqual([]);
          expect(await read(owner)).toHaveLength(1);
        } finally {
          vi.unstubAllEnvs();
        }
      }
    });
  }
});
