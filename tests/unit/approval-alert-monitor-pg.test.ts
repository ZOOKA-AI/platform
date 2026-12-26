import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import {
  checkStaleApprovals,
  resetOwnerAlertsForTest,
} from "@/lib/ops/owner-alerts";

const FIXTURE = "postgresql://ci:ci@127.0.0.1:5432/approval_reporter_qa";
const RUNTIME_DB = "approval_monitor_runtime_qa";
const BASE = `postgresql://ci:ci@127.0.0.1:5432/${RUNTIME_DB}`;
const REPORTER = `postgresql://zooka_approval_reporter:fixture-only@127.0.0.1:5432/${RUNTIME_DB}`;
const PLATFORM = `postgresql://zooka_platform:fixture-only@127.0.0.1:5432/${RUNTIME_DB}`;
const NOW = new Date("2026-12-26T12:00:00Z");
const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "20000000-0000-4000-8000-000000000002";

function verifyFixtureEnvironment() {
  if (
    process.env.ZOOKA_APPROVAL_REPORTER_DISPOSABLE !== "1" ||
    process.env.ZOOKA_APPROVAL_REPORTER_DATABASE_URL !== FIXTURE
  ) {
    throw new Error("Local PostgreSQL fixture required");
  }
  for (const name of [
    "PGHOST",
    "PGHOSTADDR",
    "PGPORT",
    "PGDATABASE",
    "PGUSER",
    "PGPASSWORD",
    "PGOPTIONS",
    "PGSERVICE",
    "PGSERVICEFILE",
    "PGSSLMODE",
    "PGSSLROOTCERT",
    "PGSSLCERT",
    "PGSSLKEY",
  ]) {
    if (process.env[name]) {
      throw new Error(
        "Unset ambient libpq connection settings before running the fixture"
      );
    }
  }
  if (
    process.env.NODE_USE_ENV_PROXY === "1" ||
    process.env.NODE_OPTIONS?.includes("--use-env-proxy")
  ) {
    throw new Error(
      "Disable environment proxying for the isolated receiver test"
    );
  }
}

async function prepareFixtureDatabase() {
  const fixture = postgres(FIXTURE, { prepare: false });
  try {
    const [identity] = await fixture`
      SELECT current_database() AS db, current_user AS role,
        current_setting('server_version_num')::int AS version,
        (SELECT array_agg(datname::text ORDER BY datname) FROM pg_database WHERE NOT datistemplate) AS databases,
        NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('zooka_platform', 'zooka_approval_reporter')) AS fresh_roles
    `;
    if (
      identity?.db !== "approval_reporter_qa" ||
      identity.role !== "ci" ||
      identity.version < 170_000 ||
      identity.version >= 180_000 ||
      identity.databases.join(",") !== "approval_reporter_qa,postgres" ||
      !identity.fresh_roles
    ) {
      throw new Error("Fresh PostgreSQL 17 fixture required");
    }
    await fixture`CREATE DATABASE approval_monitor_runtime_qa TEMPLATE template0`;
  } finally {
    await fixture.end();
  }
}

async function applyMonitor(pg: postgres.Sql) {
  const monitor = await readFile(
    "lib/db/migrations/pending/0093_approval_alert_monitor.sql",
    "utf8"
  );
  await pg.begin(async (tx) => {
    await tx`SET LOCAL ROLE approval_fixture_migrator`;
    await tx.unsafe(monitor).simple();
  });
}

describe.skipIf(process.env.ZOOKA_TEST_APPROVAL_MONITOR_PG17 !== "1")(
  "approval monitor on disposable PostgreSQL 17",
  () => {
    let pg: postgres.Sql;
    let receiver: Server | undefined;
    let endpoint = "";
    let receiverStatus = 204;
    const receipts: { body: unknown; auth?: string }[] = [];

    beforeAll(async () => {
      verifyFixtureEnvironment();
      await prepareFixtureDatabase();

      pg = postgres(BASE, { prepare: false });
      await pg`CREATE ROLE zooka_platform LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD 'fixture-only'`;
      await pg`CREATE ROLE approval_fixture_migrator NOLOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS`;
      await pg`GRANT USAGE ON SCHEMA public TO zooka_platform`;
      // Apply the real ordering and replay the monitor migration before supplying fixture logins.
      for (const name of [
        "0027_agent_command_center.sql",
        "pending/0028_agent_tenant_scope.sql",
        "pending/0030_agent_rls_policies.sql",
        "pending/0031_tenant_runtime_role.sql",
      ]) {
        const sql = await readFile(`lib/db/migrations/${name}`, "utf8");
        await pg.begin(async (tx) => {
          for (const statement of sql.split("--> statement-breakpoint")) {
            if (statement.trim()) {
              await tx.unsafe(statement).simple();
            }
          }
        });
      }
      // Exercise the ordinary migration owner path, including PG17's role-admin grant.
      await pg`ALTER SCHEMA public OWNER TO approval_fixture_migrator`;
      await pg`ALTER TABLE public."AgentApproval" OWNER TO approval_fixture_migrator`;
      await pg`CREATE FUNCTION public.fixture_no_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture'; END $$`;
      await applyMonitor(pg);
      await applyMonitor(pg);
      await pg`ALTER ROLE zooka_approval_reporter LOGIN PASSWORD 'fixture-only'`;
      await pg`CREATE TABLE public.qa_unrelated_approval_data (private_note text)`;

      receiver = createServer(async (request, response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
          chunks.push(chunk);
        }
        receipts.push({
          body: JSON.parse(Buffer.concat(chunks).toString()),
          auth: request.headers["x-zooka-test-auth"] as string | undefined,
        });
        response.writeHead(receiverStatus).end();
      });
      await new Promise<void>((resolve) =>
        receiver?.listen(0, "127.0.0.1", resolve)
      );
      const address = receiver.address();
      if (!address || typeof address === "string") {
        throw new Error("Isolated receiver did not start");
      }
      endpoint = `http://127.0.0.1:${address.port}/qa-owner`;
    });

    beforeEach(async () => {
      await pg`DELETE FROM public.approval_alert_delivery`;
      await pg`DELETE FROM public."AgentApproval"`;
      await pg`INSERT INTO public."AgentApproval" ("organizationId", status, reason, "createdAt") VALUES
        (${ORG_A}, 'pending', 'private fixture', ${"2026-12-25T11:00:00Z"}::text::timestamp),
        (${ORG_B}, 'pending', 'private fixture', ${"2026-12-25T13:00:00Z"}::text::timestamp)`;
      receipts.length = 0;
      receiverStatus = 204;
      resetOwnerAlertsForTest();
      vi.stubEnv("VERCEL_ENV", "");
      vi.stubEnv("TENANT_RLS_ENABLED", "on");
      vi.stubEnv("DATABASE_URL_APPROVAL_REPORTER", REPORTER);
      vi.stubEnv("DATABASE_URL_PLATFORM", PLATFORM);
      vi.stubEnv("ALERT_WEBHOOK_URL", endpoint);
      vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", "x-zooka-test-auth");
      vi.stubEnv("ALERT_WEBHOOK_AUTH_VALUE", "isolated-receiver-only");
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      await pg?.end({ timeout: 5 });
      if (receiver) {
        await new Promise<void>((resolve) => receiver?.close(() => resolve()));
      }
    });

    test("one authenticated HTTP receipt survives concurrent passes and process reset", async () => {
      const results = await Promise.all([
        checkStaleApprovals(NOW, 0),
        checkStaleApprovals(NOW, 0),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([
        "sent",
        "throttled",
      ]);
      expect(results.map((result) => result.count)).toEqual([1, 1]);
      resetOwnerAlertsForTest();
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "throttled",
        count: 1,
      });
      expect(receipts).toEqual([
        {
          auth: "isolated-receiver-only",
          body: {
            event: "agent_approvals_pending_24h",
            count: 1,
            thresholdHours: 24,
            text: expect.stringContaining("remain blocked"),
          },
        },
      ]);
      expect(
        await pg`SELECT status FROM public."AgentApproval" ORDER BY 1`
      ).toEqual([{ status: "pending" }, { status: "pending" }]);
    });

    test("a rejected attempt stays deduplicated until the window expires", async () => {
      receiverStatus = 503;
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: 1,
      });
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "throttled",
        count: 1,
      });
      expect(receipts).toHaveLength(1);
      await pg`UPDATE public.approval_alert_delivery SET next_attempt_at = statement_timestamp() - interval '1 second'`;
      receiverStatus = 204;
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "sent",
        count: 1,
      });
      expect(receipts).toHaveLength(2);
    });

    test("wrong, missing or widened credentials fail closed without sending", async () => {
      vi.stubEnv("DATABASE_URL_APPROVAL_REPORTER", BASE);
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      vi.stubEnv("DATABASE_URL_APPROVAL_REPORTER", "");
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      vi.stubEnv("DATABASE_URL_APPROVAL_REPORTER", REPORTER);
      vi.stubEnv("DATABASE_URL_PLATFORM", BASE);
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      vi.stubEnv("DATABASE_URL_PLATFORM", FIXTURE);
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      resetOwnerAlertsForTest();
      expect(
        await checkStaleApprovals(new Date("2026-12-25T12:00:00Z"), 0)
      ).toEqual({
        status: "failed",
        count: null,
      });
      vi.stubEnv(
        "DATABASE_URL_PLATFORM",
        `${PLATFORM}?statement_timeout=0&lock_timeout=0`
      );
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      vi.stubEnv("DATABASE_URL_PLATFORM", PLATFORM);
      await pg`GRANT SELECT (reason) ON public."AgentApproval" TO zooka_approval_reporter`;
      try {
        expect(await checkStaleApprovals(NOW, 0)).toEqual({
          status: "failed",
          count: null,
        });
      } finally {
        await pg`REVOKE SELECT (reason) ON public."AgentApproval" FROM zooka_approval_reporter`;
      }
      await pg`GRANT SELECT ON public.qa_unrelated_approval_data TO zooka_approval_reporter`;
      try {
        expect(await checkStaleApprovals(NOW, 0)).toEqual({
          status: "failed",
          count: null,
        });
      } finally {
        await pg`REVOKE SELECT ON public.qa_unrelated_approval_data FROM zooka_approval_reporter`;
      }
      expect(receipts).toHaveLength(0);
    });

    test("a locked delivery window fails within the lock timeout", async () => {
      await pg`INSERT INTO public.approval_alert_delivery VALUES ('agent_approvals_pending_24h', statement_timestamp() - interval '1 second')`;
      await pg.begin(async (tx) => {
        await tx`SELECT alert_key FROM public.approval_alert_delivery FOR UPDATE`;
        const start = performance.now();
        expect(await checkStaleApprovals(NOW, 0)).toEqual({
          status: "failed",
          count: null,
        });
        expect(performance.now() - start).toBeLessThan(5000);
      });
      expect(receipts).toHaveLength(0);
    });

    test("migration replay refuses an unrelated role's grant on the delivery ledger", async () => {
      await pg`GRANT SELECT (next_attempt_at) ON public.approval_alert_delivery TO zooka_runtime`;
      try {
        await expect(applyMonitor(pg)).rejects.toThrow(
          "approval_alert_delivery_unverified_acl"
        );
      } finally {
        await pg`REVOKE SELECT (next_attempt_at) ON public.approval_alert_delivery FROM zooka_runtime`;
      }
    });

    test("migration replay refuses a delivery ledger without its primary key", async () => {
      await pg`ALTER TABLE public.approval_alert_delivery DROP CONSTRAINT approval_alert_delivery_pkey`;
      try {
        await expect(applyMonitor(pg)).rejects.toThrow(
          "approval_alert_delivery_unverified_schema"
        );
      } finally {
        await pg`ALTER TABLE public.approval_alert_delivery ADD PRIMARY KEY (alert_key)`;
      }
    });
  }
);
