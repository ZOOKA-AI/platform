import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as unknown, context: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return state.db;
  },
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: state.context }));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: vi.fn(),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

import { DELETE } from "@/app/api/integrations/n8n/route";

const workspace = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const alice = "20000000-0000-4000-8000-000000000001";
const bob = "20000000-0000-4000-8000-000000000002";
let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  state.db = drizzle(pg);
  await pg.exec(
    'CREATE TABLE "N8nConnection" ("organizationId" uuid PRIMARY KEY)'
  );
});

beforeEach(async () => {
  await pg.exec('TRUNCATE "N8nConnection"');
  await pg.query('INSERT INTO "N8nConnection" VALUES ($1), ($2)', [
    workspace,
    other,
  ]);
  state.context.mockResolvedValue({
    organizationId: workspace,
    role: "owner",
    user: { type: "regular" },
  });
});

afterAll(async () => {
  await pg.close();
});

async function remainingWorkspaces() {
  const result = await pg.query<{ id: string }>(
    'SELECT "organizationId" AS id FROM "N8nConnection" ORDER BY id'
  );
  return result.rows.map((row) => row.id);
}
const allActors = [
  { org: workspace, user: alice },
  { org: workspace, user: bob },
  { org: other, user: alice },
];

test("a member revokes only their personal n8n connection, leaves legacy storage untouched and may retry", async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await DELETE();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ connected: false });
    expect(await remainingActors()).toEqual(allActors.slice(1));
    expect(
      (
        await pg.query(
          "SELECT encrypted_tokens, status, revoked_at FROM personal_integration_connection WHERE organization_id=$1 AND user_id=$2",
          [workspace, alice]
        )
      ).rows
    ).toEqual([
      { encrypted_tokens: "", status: "revoked", revoked_at: expect.any(Date) },
    ]);
    expect((await pg.query('SELECT * FROM "N8nConnection"')).rows).toEqual([
      { organizationId: workspace },
    ]);
  }
});

test("refuses a workspace member before touching storage", async () => {
  state.context.mockResolvedValue({
    organizationId: workspace,
    role: "member",
    user: { type: "regular" },
  });
  expect((await DELETE()).status).toBe(403);
  expect(await remainingWorkspaces()).toEqual([workspace, other]);
});

test("reports a failed disconnect when the database rejects the delete", async () => {
  await pg.exec(
    'ALTER TABLE "N8nConnection" RENAME TO "UnavailableConnection"'
  );
  try {
    const response = await DELETE();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  } finally {
    await pg.exec(
      'ALTER TABLE "UnavailableConnection" RENAME TO "N8nConnection"'
    );
  }
  expect(await remainingActors()).toEqual(allActors);
});

test("reports a failed disconnect when the row remains after a delete", async () => {
  await pg.exec(
    'CREATE RULE retain_connection AS ON DELETE TO "N8nConnection" DO INSTEAD NOTHING'
  );
  try {
    const response = await DELETE();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
    expect(await remainingActors()).toEqual(allActors);
  } finally {
    await pg.exec(
      "DROP RULE retain_connection ON personal_integration_connection"
    );
  }
});
