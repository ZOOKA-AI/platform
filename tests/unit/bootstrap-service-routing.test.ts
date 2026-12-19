import { PGlite } from "@electric-sql/pglite";
import { compare } from "bcrypt-ts";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { user } from "@/lib/db/schema";
import { runWithCommanderDb } from "@/lib/db/tenant-context";

// Only the transport is substituted. Application queries, their predicates and
// RLS/privilege decisions execute in PostgreSQL, without any network access.
const handles = vi.hoisted(() => ({
  primary: null as unknown,
  service: null as unknown,
}));
vi.mock("postgres", () => ({ default: () => ({}) }));
vi.mock("@/lib/db/pool-lifecycle", () => ({
  attachPostgresPool: (factory: () => unknown) => factory(),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/date-params", () => ({
  drizzleDateSafe: () => handles.primary,
}));
vi.mock("@/lib/db/service-client", () => ({
  serviceConnectionAvailable: () => Boolean(process.env.DATABASE_URL_SERVICE),
  serviceDb: () => handles.service,
}));

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORG_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let pg: PGlite;
let queries: typeof import("@/lib/db/queries");
let catalog: typeof import("@/lib/integrations/catalog");
let primary: ReturnType<typeof drizzle>;
let service: ReturnType<typeof drizzle>;
let tenant: ReturnType<typeof drizzle>;

function roleDatabase(
  role: "zooka_app" | "zooka_runtime" | "zooka_service" | "postgres"
) {
  return drizzle(async (statement, params, method) =>
    pg.transaction(async (tx) => {
      await tx.exec(`SET LOCAL ROLE ${role}`);
      await tx.query(
        "SELECT set_config('app.organization_id', $1, true), set_config('app.user_id', $2, true)",
        [
          role === "zooka_runtime" ? ORG_A : "",
          role === "zooka_runtime" ? USER_A : "",
        ]
      );
      const result = await tx.query(statement, params, {
        rowMode: method === "all" ? "array" : "object",
      });
      return { rows: result.rows };
    })
  );
}

beforeAll(async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("NEXT_PHASE", undefined);
  vi.stubEnv("DATABASE_URL", "postgresql://synthetic@127.0.0.1/test");
  vi.stubEnv("POSTGRES_URL", undefined);
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  pg = new PGlite();
  await pg.exec(`
    CREATE ROLE zooka_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
    CREATE ROLE zooka_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
    CREATE ROLE zooka_service NOLOGIN NOSUPERUSER NOBYPASSRLS;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO zooka_app, zooka_runtime, zooka_service;

    CREATE TABLE "User" (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email varchar(64) NOT NULL,
      password varchar(64), "emailVerifiedAt" timestamp, "createdAt" timestamp DEFAULT now(),
      "signupSource" varchar(64), "signupMedium" varchar(64),
      "signupCampaign" varchar(64), "signupReferrer" varchar(190)
    );
    CREATE TABLE "PasswordResetToken" (
      "tokenHash" varchar(64) PRIMARY KEY, "userId" uuid NOT NULL REFERENCES "User"(id),
      "expiresAt" timestamp NOT NULL, "usedAt" timestamp, "createdAt" timestamp DEFAULT now()
    );
    CREATE TABLE "Organization" (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE "OrganizationMember" (
      "organizationId" uuid REFERENCES "Organization"(id), "userId" uuid REFERENCES "User"(id),
      role text NOT NULL, "createdAt" timestamp NOT NULL DEFAULT now(),
      PRIMARY KEY ("organizationId", "userId")
    );
    CREATE TABLE usage_counter (
      workspace_id uuid NOT NULL, metric text NOT NULL, period_start date NOT NULL,
      used integer NOT NULL, updated_at timestamp DEFAULT now(),
      PRIMARY KEY (workspace_id, metric, period_start)
    );
    CREATE TABLE integration_audit (
      workspace_id uuid NOT NULL, user_id uuid, provider text NOT NULL,
      action text NOT NULL, detail jsonb NOT NULL
    );
    CREATE TABLE "WebhookRateBucket" (
      key text NOT NULL, bucket bigint NOT NULL, count integer NOT NULL DEFAULT 0,
      "expiresAt" timestamptz NOT NULL, PRIMARY KEY (key, bucket)
    );
    CREATE INDEX "WebhookRateBucket_expiresAt_idx" ON "WebhookRateBucket" ("expiresAt");

    GRANT SELECT, UPDATE ON "User" TO zooka_app, zooka_runtime;
    GRANT SELECT ON "Organization", "OrganizationMember" TO zooka_app, zooka_runtime;
    GRANT SELECT, INSERT, UPDATE ON "User", "PasswordResetToken", usage_counter TO zooka_service;
    GRANT SELECT ON "Organization", "OrganizationMember" TO zooka_service;
    GRANT SELECT, INSERT ON integration_audit TO zooka_service;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "WebhookRateBucket" TO zooka_service;

    CREATE POLICY user_identity ON "User" TO zooka_app, zooka_runtime
      USING (id::text = current_setting('app.user_id', true));
    CREATE POLICY organization_tenant ON "Organization" TO zooka_app, zooka_runtime
      USING (id::text = current_setting('app.organization_id', true));
    CREATE POLICY membership_tenant ON "OrganizationMember" TO zooka_app, zooka_runtime
      USING ("organizationId"::text = current_setting('app.organization_id', true));
  `);
  for (const table of [
    "User",
    "PasswordResetToken",
    "Organization",
    "OrganizationMember",
    "usage_counter",
    "integration_audit",
    "WebhookRateBucket",
  ]) {
    await pg.exec(`
      ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
      CREATE POLICY bootstrap_service ON "${table}" TO zooka_service USING (true) WITH CHECK (true);
    `);
  }
  primary = roleDatabase("zooka_app");
  service = roleDatabase("zooka_service");
  tenant = roleDatabase("zooka_runtime");
  handles.primary = primary;
  handles.service = service;
  queries = await import("@/lib/db/queries");
  catalog = await import("@/lib/integrations/catalog");
});

beforeEach(async () => {
  vi.stubEnv(
    "DATABASE_URL_SERVICE",
    "postgresql://service:synthetic@127.0.0.1/test"
  );
  handles.service = service;
  await pg.exec(`
    TRUNCATE "User", "PasswordResetToken", "Organization", "OrganizationMember",
      usage_counter, integration_audit, "WebhookRateBucket";
    INSERT INTO "User" (id, email, password) VALUES
      ('${USER_A}', 'a@example.test', 'original-a'), ('${USER_B}', 'b@example.test', 'original-b');
    INSERT INTO "Organization" (id, name) VALUES
      ('${ORG_A}', 'Alpha'), ('${ORG_B}', 'Beta'), ('${ORG_C}', 'Other user');
    INSERT INTO "OrganizationMember" ("organizationId", "userId", role, "createdAt") VALUES
      ('${ORG_A}', '${USER_A}', 'owner', '2026-01-01'),
      ('${ORG_B}', '${USER_A}', 'member', '2026-01-02'),
      ('${ORG_C}', '${USER_B}', 'owner', '2026-01-03');
  `);
});

afterAll(async () => {
  await pg?.close();
  vi.unstubAllEnvs();
});

describe("bootstrap operations with restricted primary and tenant roles", () => {
  it("keeps account creation and bootstrap ledgers inaccessible through both request handles", async () => {
    for (const db of [primary, tenant]) {
      await expect(
        db.insert(user).values({ email: "blocked@example.test" })
      ).rejects.toThrow();
      await expect(
        db.execute(sql`SELECT * FROM "PasswordResetToken"`)
      ).rejects.toThrow();
      await expect(
        db.execute(sql`SELECT * FROM usage_counter`)
      ).rejects.toThrow();
      await expect(
        db.execute(
          sql`INSERT INTO integration_audit VALUES (${ORG_A}, null, 'test', 'blocked', '{}')`
        )
      ).rejects.toThrow();
    }
    const { rows } = await pg.query<{ privileged: boolean }>(`
      SELECT rolsuper OR rolbypassrls AS privileged FROM pg_roles WHERE rolname = 'zooka_service'
    `);
    expect(rows[0].privileged).toBe(false);
  });

  it("creates a guest before any session or tenant exists", async () => {
    const [guest] = await queries.createGuestUser();
    expect(guest.id).toBeTruthy();
    expect(guest.email).toMatch(/^guest-\d+$/);
    const { rows } = await pg.query<{ password: string }>(
      `SELECT password FROM "User" WHERE id = $1`,
      [guest.id]
    );
    expect(rows[0].password).toMatch(/^\$2[aby]\$/);
  });

  it("resets only the claimed account and revokes its other links without a session", async () => {
    await queries.createPasswordResetToken(USER_A, "current-link");
    await queries.createPasswordResetToken(USER_A, "older-link");
    await queries.createPasswordResetToken(USER_B, "other-account-link");
    expect(
      await queries.consumePasswordResetToken(
        "current-link",
        "new-private-password"
      )
    ).toBe(true);
    expect(
      await queries.consumePasswordResetToken(
        "current-link",
        "replayed-password"
      )
    ).toBe(false);
    expect(
      await queries.consumePasswordResetToken("older-link", "older-password")
    ).toBe(false);
    const accounts = await pg.query<{ id: string; password: string }>(
      `SELECT id, password FROM "User" ORDER BY id`
    );
    expect(
      await compare("new-private-password", accounts.rows[0].password)
    ).toBe(true);
    expect(accounts.rows[1].password).toBe("original-b");
    const tokens = await pg.query<{ tokenHash: string; used: boolean }>(`
      SELECT "tokenHash", "usedAt" IS NOT NULL AS used FROM "PasswordResetToken" ORDER BY "tokenHash"
    `);
    expect(tokens.rows).toEqual([
      { tokenHash: "current-link", used: true },
      { tokenHash: "older-link", used: true },
      { tokenHash: "other-account-link", used: false },
    ]);
  });

  it("does not change the account for an expired or missing reset token", async () => {
    await pg.query(
      `INSERT INTO "PasswordResetToken" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, now() - interval '1 hour')`,
      ["expired", USER_A]
    );
    expect(
      await queries.consumePasswordResetToken("expired", "invalid-password")
    ).toBe(false);
    expect(
      await queries.consumePasswordResetToken("missing", "invalid-password")
    ).toBe(false);
    const { rows } = await pg.query<{ password: string }>(
      `SELECT password FROM "User" WHERE id = $1`,
      [USER_A]
    );
    expect(rows[0].password).toBe("original-a");
  });

  it("lists all of the user's workspaces while a different tenant scope is active", async () => {
    const choices = await runWithCommanderDb(tenant, async () =>
      queries.getWorkspacesForUser(USER_A)
    );
    expect(choices).toEqual([
      { id: ORG_A, name: "Alpha", role: "owner" },
      { id: ORG_B, name: "Beta", role: "member" },
    ]);
  });

  it("refuses bootstrap work when the service connection is missing", async () => {
    vi.stubEnv("DATABASE_URL_SERVICE", undefined);
    await expect(
      queries.consumePasswordResetToken("missing", "unused")
    ).rejects.toThrow(/DATABASE_URL_SERVICE/);
    await expect(queries.createGuestUser()).rejects.toThrow();
    expect(() => queries.getWorkspacesForUser(USER_A)).toThrow(
      /DATABASE_URL_SERVICE/
    );
    const { rows } = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "User"`
    );
    expect(rows[0].n).toBe(2);
  });
});

it("keeps integration usage and append-only audit scoped to the supplied workspace on the service handle", async () => {
  await runWithCommanderDb(tenant, async () => {
    await catalog.recordIntegrationUsage(ORG_A, "connector_read", 2);
    await catalog.recordIntegrationUsage(ORG_A, "connector_read");
    await catalog.recordIntegrationUsage(ORG_B, "connector_read", 7);
    expect(await catalog.getIntegrationUsage(ORG_A, "connector_read")).toBe(3);
    expect(await catalog.getIntegrationUsage(ORG_B, "connector_read")).toBe(7);
    expect(await catalog.getIntegrationUsage(ORG_A, "unused_metric")).toBe(0);
    expect(await catalog.getIntegrationUsage(ORG_C, "connector_read")).toBe(0);
    await catalog.appendAudit({
      workspaceId: ORG_A,
      providerId: "test",
      action: "read",
      userId: USER_A,
      detail: { count: 3 },
    });
  });
  const { rows } = await pg.query(
    "SELECT workspace_id, user_id, provider, action, detail FROM integration_audit"
  );
  expect(rows).toEqual([
    {
      workspace_id: ORG_A,
      user_id: USER_A,
      provider: "test",
      action: "read",
      detail: { count: 3 },
    },
  ]);
  await expect(
    service.execute(sql`DELETE FROM integration_audit`)
  ).rejects.toThrow();
});

describe("webhook counters with DML-only service access", () => {
  it("shares counters on a provisioned table without requiring table ownership", async () => {
    await expect(
      service.execute(
        sql`ALTER TABLE "WebhookRateBucket" ENABLE ROW LEVEL SECURITY`
      )
    ).rejects.toThrow();
    const { postgresRateLimitStore } = await import(
      "@/lib/webhooks/rate-limit"
    );
    const first = postgresRateLimitStore();
    const second = postgresRateLimitStore();
    const expiresAt = new Date(Date.now() + 60_000);
    expect(await first.consume("same-client", 1, expiresAt)).toBe(1);
    expect(await second.consume("same-client", 1, expiresAt)).toBe(2);
    expect(await first.consume("other-client", 1, expiresAt)).toBe(1);
  });

  it("retains RLS and public-grant hardening for a legacy owner connection", async () => {
    await pg.exec(`
      ALTER TABLE "WebhookRateBucket" DISABLE ROW LEVEL SECURITY;
      GRANT ALL ON "WebhookRateBucket" TO anon, authenticated, PUBLIC;
    `);
    handles.service = roleDatabase("postgres");
    vi.resetModules();
    const { postgresRateLimitStore } = await import(
      "@/lib/webhooks/rate-limit"
    );
    expect(
      await postgresRateLimitStore().consume("legacy-client", 2, new Date())
    ).toBe(1);
    const { rows } = await pg.query<{
      rls: boolean;
      anon: boolean;
      authenticated: boolean;
    }>(`
      SELECT relrowsecurity AS rls,
        has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS anon,
        has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS authenticated
      FROM pg_class WHERE oid = 'public."WebhookRateBucket"'::regclass
    `);
    expect(rows).toEqual([{ rls: true, anon: false, authenticated: false }]);
  });
});
