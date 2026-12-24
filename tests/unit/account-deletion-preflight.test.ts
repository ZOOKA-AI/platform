import { PGlite } from "@electric-sql/pglite";
import { type SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { runWithCommanderDb } from "@/lib/db/tenant-context";

const mocks = vi.hoisted(() => ({
  primary: null as unknown,
  listBlobs: vi.fn(),
  deleteBlob: vi.fn(),
  captureException: vi.fn(),
  language: "en",
}));
vi.mock("postgres", () => ({ default: () => ({}) }));
vi.mock("@/lib/db/pool-lifecycle", () => ({
  attachPostgresPool: (factory: () => unknown) => factory(),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/date-params", () => ({
  drizzleDateSafe: () => mocks.primary,
}));
vi.mock("@vercel/blob", () => ({
  list: mocks.listBlobs,
  del: mocks.deleteBlob,
}));
vi.mock("@sentry/nextjs", () => ({ captureException: mocks.captureException }));
vi.mock("@vercel/functions", () => ({ ipAddress: () => "198.51.100.10" }));
vi.mock("@/lib/ratelimit", () => ({ checkIpRateLimit: async () => undefined }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => mocks.language }));
vi.mock("@/lib/db/request-tenant", () => ({
  // The tests publish a real restricted transaction explicitly below.
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({ user: { id: USER, type: "regular" } }),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHAT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DOCUMENT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const BLOB = "https://blob.example.test/synthetic-file";

let pg: PGlite;
let database: ReturnType<typeof drizzle>;
let DELETE: typeof import("@/app/api/account/route").DELETE;

/** PGlite uses { rows }; postgres.js returns those rows directly for raw SQL. */
function postgresRows<T extends object>(db: T): T {
  return new Proxy(db, {
    get(target, property) {
      if (property === "execute") {
        return async (statement: SQL) => {
          const execute = Reflect.get(target, property) as (
            statement: SQL
          ) => Promise<{ rows: unknown[] }>;
          return (await execute.call(target, statement)).rows;
        };
      }
      if (property === "transaction") {
        return async (work: (tx: object) => Promise<unknown>) => {
          const transaction = Reflect.get(target, property) as (
            work: (tx: object) => Promise<unknown>
          ) => Promise<unknown>;
          return transaction.call(target, (tx) => work(postgresRows(tx)));
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

beforeAll(async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("DATABASE_URL", "postgresql://synthetic@127.0.0.1/test");
  vi.stubEnv("POSTGRES_URL", undefined);
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "synthetic-blob-token");
  pg = new PGlite();
  // Minimal shapes for the existing deletion queries; all rows are disposable
  // fixtures. The Blob SDK is mocked, so no external files can be listed/deleted.
  await pg.exec(`
    CREATE ROLE account_test_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid, role text);
    CREATE TABLE "Subscription" ("organizationId" uuid, status text, plan text);
    CREATE TABLE "Chat" (id uuid, "organizationId" uuid, "userId" uuid);
    CREATE TABLE "Document" (id uuid, "organizationId" uuid, "userId" uuid);
    CREATE TABLE "Suggestion" ("documentId" uuid, "userId" uuid);
    CREATE TABLE "Invitation" ("organizationId" uuid, "invitedBy" uuid);
    CREATE TABLE "UsageEvent" ("organizationId" uuid, "userId" uuid);
    CREATE TABLE "AgentMessage" ("userId" uuid);
  `);
  for (const table of ["Vote", "Vote_v2", "Message", "Message_v2", "Stream"]) {
    await pg.exec(`CREATE TABLE "${table}" ("chatId" uuid)`);
  }
  for (const table of [
    "AgentApproval",
    "AgentExecution",
    "AgentDecision",
    "BrowserSession",
    "AgentSchedule",
    "AgentTask",
  ]) {
    await pg.exec(`CREATE TABLE "${table}" ("organizationId" uuid)`);
  }
  const tables = await pg.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`
  );
  for (const { name } of tables.rows) {
    await pg.exec(`
      ALTER TABLE "${name}" ENABLE ROW LEVEL SECURITY;
      CREATE POLICY fixture_access ON "${name}" TO account_test_runtime USING (true) WITH CHECK (true);
    `);
  }
  await pg.exec(`GRANT USAGE ON SCHEMA public TO account_test_runtime;
    GRANT SELECT, DELETE ON ALL TABLES IN SCHEMA public TO account_test_runtime`);
  database = drizzle(pg);
  mocks.primary = postgresRows(database);
  ({ DELETE } = await import("@/app/api/account/route"));
});

beforeEach(async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  mocks.language = "en";
  mocks.listBlobs
    .mockReset()
    .mockResolvedValue({ blobs: [{ url: BLOB }], hasMore: false });
  mocks.deleteBlob.mockReset().mockResolvedValue(undefined);
  mocks.captureException.mockReset();
  await pg.exec(`
    GRANT DELETE ON ALL TABLES IN SCHEMA public TO account_test_runtime;
    TRUNCATE "User", "Organization", "OrganizationMember", "Subscription", "Chat", "Document";
    INSERT INTO "User" VALUES ('${USER}');
    INSERT INTO "Organization" VALUES ('${ORG}');
    INSERT INTO "OrganizationMember" VALUES ('${ORG}', '${USER}', 'owner');
    INSERT INTO "Subscription" VALUES ('${ORG}', 'active', 'free');
    INSERT INTO "Chat" VALUES ('${CHAT}', '${ORG}', '${USER}');
    INSERT INTO "Document" VALUES ('${DOCUMENT}', '${ORG}', '${USER}');
  `);
});

afterAll(async () => {
  await pg?.close();
  vi.unstubAllEnvs();
});

function request() {
  return new Request("https://app.example.test/api/account", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirmation: "DELETE" }),
  });
}

async function asRuntime() {
  return database.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE account_test_runtime`);
    return runWithCommanderDb(postgresRows(tx), () => DELETE(request()));
  });
}

it.each([
  "User",
  "AgentExecution",
  "Message_v2",
  "Suggestion",
  "Organization",
  "Subscription",
])(
  "returns 503 before any Blob operation when the active transaction cannot DELETE %s",
  async (table) => {
    await pg.exec(`REVOKE DELETE ON "${table}" FROM account_test_runtime`);
    const response = await asRuntime();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      reason: "deletion_unavailable",
      error:
        "Account deletion is unavailable right now. No files or account data were deleted. Contact support.",
    });
    expect(mocks.listBlobs).not.toHaveBeenCalled();
    expect(mocks.deleteBlob).not.toHaveBeenCalled();
    expect(mocks.captureException).not.toHaveBeenCalled();
    const { rows } = await pg.query<{
      users: number;
      chats: number;
      documents: number;
    }>(`
      SELECT (SELECT count(*)::int FROM "User") AS users,
        (SELECT count(*)::int FROM "Chat") AS chats,
        (SELECT count(*)::int FROM "Document") AS documents
    `);
    expect(rows).toEqual([{ users: 1, chats: 1, documents: 1 }]);
  }
);

it("returns a localized unavailable message without database role or table details", async () => {
  mocks.language = "ar";
  await pg.exec(`REVOKE DELETE ON "User" FROM account_test_runtime`);
  const response = await asRuntime();
  expect(response.status).toBe(503);
  const payload = await response.json();
  expect(payload.reason).toBe("deletion_unavailable");
  expect(payload.error).toContain("لم تُحذف أي ملفات أو بيانات");
  expect(payload.error).not.toMatch(
    /User|account_test_runtime|DELETE|permission/
  );
  expect(mocks.listBlobs).not.toHaveBeenCalled();
  expect(mocks.deleteBlob).not.toHaveBeenCalled();
});

it("preserves the privileged flag-off flow on disposable records and mocked files", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  const response = await DELETE(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ deleted: true });
  expect(mocks.listBlobs).toHaveBeenCalledWith(
    expect.objectContaining({ prefix: `${ORG}/${USER}/` })
  );
  expect(mocks.deleteBlob).toHaveBeenCalledWith(
    [BLOB],
    expect.objectContaining({ token: "synthetic-blob-token" })
  );
  const { rows } = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM "User"`
  );
  expect(rows[0].n).toBe(0);
});
