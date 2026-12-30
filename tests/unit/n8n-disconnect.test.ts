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
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: state.context,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: vi.fn(),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));

import { DELETE } from "@/app/api/integrations/n8n/route";

const workspace = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const alice = "20000000-0000-4000-8000-000000000001";
const bob = "20000000-0000-4000-8000-000000000002";
let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  const dialect = new PgDialect();
  state.db = {
    execute: async (query: Parameters<typeof dialect.sqlToQuery>[0]) => {
      const compiled = dialect.sqlToQuery(query);
      return (await pg.query(compiled.sql, compiled.params)).rows;
    },
  };
  await pg.exec(`
    CREATE ROLE zooka_app NOLOGIN;
    CREATE ROLE zooka_runtime NOLOGIN;
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid, PRIMARY KEY ("organizationId", "userId"));
    INSERT INTO "Organization" VALUES ('${workspace}'), ('${other}');
    INSERT INTO "User" VALUES ('${alice}'), ('${bob}');
    INSERT INTO "OrganizationMember" VALUES ('${workspace}','${alice}'), ('${workspace}','${bob}'), ('${other}','${alice}');
    CREATE FUNCTION public.app_tenant_subject() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', nullif(current_setting('request.jwt.claim.sub', true), '')) $$;
    CREATE FUNCTION public.app_is_org_member(org text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS(SELECT 1 FROM "OrganizationMember" WHERE "organizationId"::text=org AND "userId"::text=current_setting('app.user_id',true)) $$;
    CREATE TABLE "N8nConnection" ("organizationId" uuid PRIMARY KEY);
    INSERT INTO "N8nConnection" VALUES ('${workspace}');
  `);
  await pg.exec(
    readFileSync(
      "lib/db/migrations/pending/0082_personal_integration_connections.sql",
      "utf8"
    )
  );
});

beforeEach(async () => {
  await pg.exec("DELETE FROM personal_integration_connection");
  await pg.query(
    `INSERT INTO personal_integration_connection
    (organization_id, user_id, provider_id, source, encrypted_tokens)
    VALUES ($1,$2,'n8n','n8n','synthetic-a'), ($1,$3,'n8n','n8n','synthetic-b'), ($4,$2,'n8n','n8n','synthetic-other')`,
    [workspace, alice, bob, other]
  );
  state.context.mockResolvedValue({
    organizationId: workspace,
    role: "member",
    user: { id: alice, type: "regular" },
  });
});

afterAll(async () => {
  await pg.close();
});

async function remainingActors() {
  const result = await pg.query<{ org: string; user: string }>(
    "SELECT organization_id AS org, user_id AS user FROM personal_integration_connection WHERE revoked_at IS NULL AND status <> 'revoked' ORDER BY organization_id, user_id"
  );
  return result.rows;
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

test.each([
  null,
  {
    organizationId: workspace,
    role: "owner",
    user: { id: alice, type: "guest" },
  },
])(
  "refuses an absent or guest session before touching personal storage",
  async (context) => {
    state.context.mockResolvedValue(context);
    expect((await DELETE()).status).toBe(401);
    expect(await remainingActors()).toEqual(allActors);
  }
);

test("reports a failed disconnect when the database rejects the delete", async () => {
  await pg.exec(
    "ALTER TABLE personal_integration_connection RENAME TO unavailable_connection"
  );
  try {
    const response = await DELETE();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  } finally {
    await pg.exec(
      "ALTER TABLE unavailable_connection RENAME TO personal_integration_connection"
    );
  }
  expect(await remainingActors()).toEqual(allActors);
});

test("reports a failed disconnect when the caller's row remains active after revocation", async () => {
  await pg.exec(
    "CREATE RULE retain_connection AS ON UPDATE TO personal_integration_connection DO INSTEAD NOTHING"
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
