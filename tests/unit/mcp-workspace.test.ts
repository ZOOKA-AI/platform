import { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { withMcpWorkspace } from "@/lib/mcp/workspace";

const state = vi.hoisted(() => ({ pg: null as PGlite | null }));
vi.mock("@/lib/db/queries", () => ({
  db: {
    async transaction(work: (tx: unknown) => Promise<unknown>) {
      if (!state.pg) {
        throw new Error("missing fixture");
      }
      return drizzle(state.pg).transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE mcp_app`);
        return work({
          execute: async (query: SQL) => (await tx.execute(query)).rows,
        });
      });
    },
  },
}));

const one = {
  organizationId: "11111111-0000-4000-8000-000000000001",
  userId: "11111111-0000-4000-8000-000000000002",
};
const two = {
  organizationId: "22222222-0000-4000-8000-000000000001",
  userId: "22222222-0000-4000-8000-000000000002",
};
const pg = new PGlite();
function active() {
  return commanderActiveDb() as { execute: (query: SQL) => Promise<unknown[]> };
}
beforeAll(async () => {
  state.pg = pg;
  await pg.exec(`
    CREATE ROLE mcp_app NOLOGIN NOBYPASSRLS NOSUPERUSER;
    CREATE TABLE "OrganizationMember" ("organizationId" uuid,"userId" uuid,role text);
    INSERT INTO "OrganizationMember" VALUES
      ('${one.organizationId}','${one.userId}','owner'),
      ('${two.organizationId}','${two.userId}','member');
    CREATE TABLE notes (org text, note text CHECK(note<>'invalid'));
    ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY scoped ON notes FOR ALL TO mcp_app
      USING (org = current_setting('app.organization_id',true))
      WITH CHECK (org = current_setting('app.organization_id',true));
    INSERT INTO notes VALUES ('${one.organizationId}','first'),('${two.organizationId}','second');
    CREATE TABLE receipts (amount int);
    GRANT SELECT ON "OrganizationMember", notes TO mcp_app;
    GRANT INSERT ON receipts, notes TO mcp_app;
  `);
});
afterAll(async () => {
  await pg.close();
});

test("each verified actor sees its own workspace, then the transaction closes", async () => {
  for (const [caller, note] of [
    [one, "first"],
    [two, "second"],
  ] as const) {
    expect(
      await withMcpWorkspace(caller, () =>
        active().execute(sql`
      SELECT note, current_setting('request.jwt.claims')::jsonb->>'sub' AS actor FROM notes
    `)
      )
    ).toEqual([{ note, actor: caller.userId }]);
    expect(commanderActiveDb()).toBeNull();
  }
});

test("refuse unrelated members or a non-admin update before metering", async () => {
  const work = vi.fn().mockResolvedValue("done");
  await expect(
    withMcpWorkspace({ ...two, userId: one.userId }, work)
  ).rejects.toThrow("membership");
  await expect(
    withMcpWorkspace(two, work, { requireAdmin: true })
  ).rejects.toThrow("membership");
  await expect(
    withMcpWorkspace({ ...one, userId: null }, work, { requireAdmin: true })
  ).rejects.toThrow("admin");
  expect(work).not.toHaveBeenCalled();
  expect(await withMcpWorkspace(one, work, { requireAdmin: true })).toEqual(
    "done"
  );
});

test("a rejected tool write rolls back the charge and receipt before retry", async () => {
  const attempt = (note: string) =>
    withMcpWorkspace(one, async () => {
      await active().execute(sql`INSERT INTO receipts VALUES (5)`);
      await active().execute(
        sql`INSERT INTO notes VALUES (${one.organizationId},${note})`
      );
    });
  await expect(attempt("invalid")).rejects.toThrow();
  expect((await pg.query("SELECT * FROM receipts")).rows).toHaveLength(0);
  await attempt("valid");
  expect((await pg.query("SELECT * FROM receipts")).rows).toEqual([
    { amount: 5 },
  ]);
});

test("a swallowed database error cannot commit an apparent success", async () => {
  await expect(
    withMcpWorkspace(one, async () => {
      await active()
        .execute(sql`SELECT 1/0`)
        .catch(() => null);
      return "empty";
    })
  ).rejects.toThrow();
});
