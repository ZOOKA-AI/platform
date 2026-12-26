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
  APPROVAL_POLICY_DIGEST,
  APPROVAL_SOURCE_OK,
  verifyAggregateReader,
} from "@/lib/db/approval-aggregate.mjs";
import {
  checkStaleApprovals,
  resetOwnerAlertsForTest,
} from "@/lib/ops/owner-alerts";
import { previewAggregateDraft } from "../../scripts/qa/approval-reporter/preview-aggregate-draft.mjs";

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
    test("restricted QA keeps both original policies and delivers only one aggregate alert", async () => {
      // Separate database on the disposable cluster verified in beforeAll. No
      // application role receives any new permission on user data in the draft.
      const isolated = "approval_restricted_qa";
      await pg`CREATE DATABASE approval_restricted_qa TEMPLATE template0`;
      const db = postgres(BASE.replace(RUNTIME_DB, isolated), {
        prepare: false,
        max: 1,
      });
      const login = REPORTER.replace(RUNTIME_DB, isolated);
      const reader = postgres(login, { prepare: false, max: 1 });
      const run = (sql: string) => db.unsafe(sql).simple();
      const snapshot = async () => {
        const [row] =
          await db.unsafe(`SELECT ${APPROVAL_POLICY_DIGEST} AS digest,
          (SELECT relacl::text FROM pg_class WHERE oid='public."AgentApproval"'::regclass) AS grants`);
        return { digest: String(row.digest), grants: row.grants };
      };
      const draft = (digest: string) =>
        db.begin(async (tx) => {
          await tx`SET LOCAL ROLE approval_fixture_migrator`;
          const [installer] =
            await tx`SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user`;
          expect(installer).toEqual({ rolsuper: false, rolbypassrls: false });
          await tx.unsafe(previewAggregateDraft(digest)).simple();
        });
      try {
        // Synthetic equivalents of the pre-existing QA roles and policies.
        await run(`
          CREATE ROLE zooka_primary NOLOGIN NOINHERIT NOBYPASSRLS;
          CREATE ROLE zooka_service NOLOGIN NOINHERIT NOBYPASSRLS;
          GRANT CREATE ON DATABASE approval_restricted_qa TO approval_fixture_migrator;
          ALTER SCHEMA public OWNER TO approval_fixture_migrator;
          CREATE TABLE public."AgentTask" (id uuid PRIMARY KEY, "organizationId" uuid NOT NULL);
          CREATE TABLE public."AgentApproval" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            "taskId" uuid, "organizationId" uuid NOT NULL, status text NOT NULL,
            reason text, "createdAt" timestamp NOT NULL);
          ALTER TABLE public."AgentApproval" ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public."AgentApproval" FORCE ROW LEVEL SECURITY;
          ALTER TABLE public."AgentTask" ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public."AgentTask" FORCE ROW LEVEL SECURITY;
          CREATE POLICY task_tenant ON public."AgentTask"
            USING ("organizationId"::text=current_setting('app.organization_id',true));
          CREATE POLICY original_tenant ON public."AgentApproval"
            USING ("organizationId"::text=current_setting('app.organization_id',true));
          CREATE POLICY existing_service ON public."AgentApproval"
            FOR SELECT TO zooka_service USING (true);
          GRANT SELECT ON public."AgentTask",public."AgentApproval" TO zooka_app,zooka_runtime,zooka_primary;
          CREATE POLICY personal_task_visibility ON public."AgentApproval" AS RESTRICTIVE
            FOR ALL TO zooka_app,zooka_runtime,zooka_primary
            USING ("taskId" IS NULL OR EXISTS (SELECT 1 FROM public."AgentTask" t
              WHERE t.id="AgentApproval"."taskId" AND t."organizationId"="AgentApproval"."organizationId"))
            WITH CHECK ("taskId" IS NULL OR EXISTS (SELECT 1 FROM public."AgentTask" t
              WHERE t.id="AgentApproval"."taskId" AND t."organizationId"="AgentApproval"."organizationId"));
          CREATE POLICY preview_personal_role_boundary ON public."AgentApproval" AS RESTRICTIVE FOR ALL TO PUBLIC
            USING (CURRENT_USER::text = ANY ('{zooka_app,zooka_runtime,zooka_primary,zooka_service}'::text[]))
            WITH CHECK (CURRENT_USER::text = ANY ('{zooka_app,zooka_runtime,zooka_primary,zooka_service}'::text[]));
          ALTER TABLE public."AgentApproval" OWNER TO approval_fixture_migrator;
          INSERT INTO public."AgentTask" VALUES
            ('30000000-0000-4000-8000-000000000001','${ORG_A}'),
            ('30000000-0000-4000-8000-000000000002','${ORG_B}');
          INSERT INTO public."AgentApproval" ("organizationId","taskId",status,reason,"createdAt") VALUES
            ('${ORG_A}',NULL,'pending','private fixture',now() AT TIME ZONE 'UTC' - interval '25h'),
            ('${ORG_B}',NULL,'pending','private fixture',now() AT TIME ZONE 'UTC' - interval '23h'),
            ('${ORG_A}','30000000-0000-4000-8000-000000000001','pending','superseded',now() AT TIME ZONE 'UTC' - interval '27h'),
            ('${ORG_A}','30000000-0000-4000-8000-000000000001','approved','closed',now() AT TIME ZONE 'UTC' - interval '1h'),
            ('${ORG_B}','30000000-0000-4000-8000-000000000001','approved','other task',now() AT TIME ZONE 'UTC');
        `);
        const before = await snapshot();
        await expect(draft(before.digest)).rejects.toThrow(
          "unverified_approval_source"
        );
        // Existing access is a prerequisite. Only the fixture provisions it.
        await run(
          'GRANT SELECT (id,"taskId","organizationId",status,"createdAt") ON public."AgentApproval" TO zooka_service'
        );
        await expect(draft((await snapshot()).digest)).rejects.toThrow(
          "unverified_approval_installer"
        );
        await run(
          "GRANT zooka_service TO approval_fixture_migrator WITH INHERIT FALSE, SET TRUE"
        );
        const approved = await snapshot();
        await expect(draft("0".repeat(64))).rejects.toThrow(
          "unverified_approval_source"
        );
        // The legacy test created a cluster-wide login. Isolate it inside a
        // reversible fixture transaction to exercise creation of a fresh role.
        await expect(
          db.begin(async (tx) => {
            await tx`ALTER ROLE zooka_approval_reporter RENAME TO legacy_fixture_reader`;
            await tx`SET LOCAL ROLE approval_fixture_migrator`;
            await tx.unsafe(previewAggregateDraft(approved.digest)).simple();
            const [fresh] =
              await tx`SELECT NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR
            rolcreatedb OR rolcreaterole OR rolreplication) AS restricted
            FROM pg_roles WHERE rolname='zooka_approval_reporter'`;
            expect(fresh?.restricted).toBe(true);
            throw new Error("rollback_fresh_install");
          })
        ).rejects.toThrow("rollback_fresh_install");
        const [rolledBack] =
          await db`SELECT to_regnamespace('zooka_monitor') IS NULL
          AND to_regclass('public.approval_alert_delivery') IS NULL AS clean`;
        expect(rolledBack.clean).toBe(true);
        // Only these PG17 deparses are accepted. Every variant still needs its
        // own independently approved digest and identical read and write rules.
        const names =
          "'zooka_app','zooka_runtime','zooka_primary','zooka_service'";
        const literal =
          "'{zooka_app,zooka_runtime,zooka_primary,zooka_service}'::text[]";
        for (const [predicate, accepted] of [
          [`CURRENT_USER IN (${names})`, true],
          [`CURRENT_USER::text IN (${names})`, true],
          [`CURRENT_USER = ANY(ARRAY[${names}]::text[])`, true],
          [`CURRENT_USER = ANY(${literal})`, true],
          [`CURRENT_USER::text = ANY(${literal})`, true],
          [
            "CURRENT_USER::text = ANY('{zooka_app,zooka_runtime,zooka_primary,zooka_service,zooka_approval_reporter}'::text[])",
            false,
          ],
          [
            "CURRENT_USER::text = ANY('{zooka_app,zooka_runtime,zooka_primary}'::text[])",
            false,
          ],
          [`CURRENT_USER::text = ANY(${literal}) OR true`, false],
          [`CURRENT_USER::text IN (${names},'zooka_approval_reporter')`, false],
          [`CURRENT_USER::text IN (${names}) OR true`, false],
          ["false", false],
        ] as const) {
          await expect(
            db.begin(async (tx) => {
              await tx.unsafe(
                `ALTER POLICY preview_personal_role_boundary ON public."AgentApproval" USING (${predicate}) WITH CHECK (${predicate})`
              );
              const [verdict] = await tx.unsafe(
                `SELECT ${APPROVAL_SOURCE_OK} AS permitted`
              );
              expect(verdict.permitted).toBe(accepted);
              throw new Error("rollback_expression");
            })
          ).rejects.toThrow("rollback_expression");
        }
        const oldRoles = [
          "zooka_app",
          "zooka_runtime",
          "zooka_primary",
        ] as const;
        const visibility = () =>
          Promise.all(
            oldRoles.map((role) =>
              db.begin(async (tx) => {
                await tx.unsafe(`SET LOCAL ROLE ${role}`);
                const counts: number[] = [];
                for (const org of [ORG_A, ORG_B]) {
                  await tx`SELECT set_config('app.organization_id',${org},true)`;
                  const [row] =
                    await tx`SELECT count(*)::int AS n FROM public."AgentApproval"`;
                  counts.push(row.n);
                }
                return counts;
              })
            )
          );
        const original = await visibility();
        expect(original).toEqual([
          [3, 1],
          [3, 1],
          [3, 1],
        ]);
        await draft(approved.digest);
        await draft(approved.digest);
        expect(await snapshot()).toEqual(approved);
        expect(await visibility()).toEqual(original);
        expect(await verifyAggregateReader(reader, approved.digest)).toBe(true);
        // A different allowed spelling must not inherit a reviewed digest.
        // Even equivalent forms must match on both sides of a single policy.
        for (const sameForm of [false, true]) {
          await expect(
            db.begin(async (tx) => {
              await tx.unsafe(
                `ALTER POLICY preview_personal_role_boundary ON public."AgentApproval"
                  USING (CURRENT_USER = ANY(${literal}))
                  WITH CHECK (CURRENT_USER${sameForm ? "" : "::text"} = ANY(${literal}))`
              );
              const [state] = await tx.unsafe(
                `SELECT ${APPROVAL_SOURCE_OK} AS compatible,
                  ${APPROVAL_POLICY_DIGEST} AS digest`
              );
              expect(state.compatible).toBe(sameForm);
              expect(state.digest).not.toBe(approved.digest);
              await tx`SET LOCAL SESSION AUTHORIZATION zooka_approval_reporter`;
              expect(await verifyAggregateReader(tx, approved.digest)).toBe(
                false
              );
              const [result] =
                await tx`SELECT zooka_monitor.overdue_approvals_24h() AS total`;
              expect(result.total).toBeNull();
              throw new Error("rollback_literal_change");
            })
          ).rejects.toThrow("rollback_literal_change");
        }
        const [ownership] = await db`SELECT
          has_schema_privilege('zooka_service','zooka_monitor','CREATE') AS retained,
          (SELECT relforcerowsecurity FROM pg_class WHERE oid='public."AgentApproval"'::regclass) AS forced`;
        expect(ownership).toEqual({ retained: false, forced: true });
        // Exercise the boundary at the same transaction timestamp in an isolated
        // rollback. The caller never supplies a cutoff to the counter.
        await expect(
          db.begin(async (tx) => {
            await tx`INSERT INTO public."AgentApproval" ("organizationId",status,"createdAt") VALUES
            (${ORG_B},'pending',(transaction_timestamp() AT TIME ZONE 'UTC') - interval '24 hours')`;
            await tx`SET LOCAL SESSION AUTHORIZATION zooka_approval_reporter`;
            const [atThreshold] =
              await tx`SELECT zooka_monitor.overdue_approvals_24h() AS total`;
            expect(atThreshold.total).toBe(2);
            throw new Error("rollback_threshold");
          })
        ).rejects.toThrow("rollback_threshold");
        for (const statement of [
          'SELECT id FROM public."AgentApproval"',
          'SELECT reason FROM public."AgentApproval"',
          'SELECT "organizationId" FROM public."AgentApproval"',
          'SELECT "taskId" FROM public."AgentApproval"',
          'SELECT "createdAt" FROM public."AgentApproval"',
          'SELECT status FROM public."AgentApproval"',
          'SELECT * FROM public."AgentTask"',
          "UPDATE public.\"AgentApproval\" SET status='approved'",
          'DELETE FROM public."AgentApproval"',
          'INSERT INTO public."AgentApproval" DEFAULT VALUES',
          'TRUNCATE public."AgentApproval"',
          "SELECT * FROM public.approval_alert_delivery",
          "SET ROLE zooka_service",
        ]) {
          await expect(reader.unsafe(statement)).rejects.toMatchObject({
            code: "42501",
          });
        }
        for (const role of [...oldRoles, "zooka_platform"]) {
          await expect(
            db.begin(async (tx) => {
              await tx.unsafe(`SET LOCAL ROLE ${role}`);
              await tx`SELECT zooka_monitor.overdue_approvals_24h()`;
            })
          ).rejects.toMatchObject({ code: "42501" });
        }
        vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", approved.digest);
        vi.stubEnv("DATABASE_URL_APPROVAL_REPORTER", login);
        vi.stubEnv(
          "DATABASE_URL_PLATFORM",
          PLATFORM.replace(RUNTIME_DB, isolated)
        );
        const results = await Promise.all([
          checkStaleApprovals(NOW, 0),
          checkStaleApprovals(NOW, 0),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([
          "sent",
          "throttled",
        ]);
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
        await db.begin(async (tx) => {
          await tx`SET LOCAL SESSION AUTHORIZATION zooka_approval_reporter`;
          expect(await verifyAggregateReader(tx, approved.digest)).toBe(true);
        });
        // Each change below is confined to the disposable database. Roll it
        // back before the next case so one denial cannot mask another.
        for (const change of [
          'GRANT SELECT(id) ON public."AgentApproval" TO zooka_approval_reporter',
          'GRANT SELECT(reason) ON public."AgentApproval" TO zooka_service',
          "CREATE SEQUENCE public.fixture_sequence; GRANT USAGE ON SEQUENCE public.fixture_sequence TO zooka_approval_reporter",
          "GRANT zooka_runtime TO zooka_service",
          "GRANT SELECT(next_attempt_at) ON public.approval_alert_delivery TO zooka_runtime",
          "ALTER TABLE public.approval_alert_delivery DROP CONSTRAINT approval_alert_delivery_pkey",
          "ALTER TABLE public.approval_alert_delivery SET UNLOGGED",
          "GRANT EXECUTE ON FUNCTION zooka_monitor.overdue_approvals_24h() TO PUBLIC",
          "GRANT USAGE ON SCHEMA zooka_monitor TO zooka_runtime",
          "GRANT CREATE ON SCHEMA zooka_monitor TO zooka_service",
          "ALTER SCHEMA zooka_monitor OWNER TO zooka_service",
          "ALTER SCHEMA zooka_monitor OWNER TO zooka_runtime",
          'REVOKE SELECT("createdAt") ON public."AgentApproval" FROM zooka_service',
          "ALTER FUNCTION zooka_monitor.overdue_approvals_24h() SECURITY INVOKER",
        ]) {
          await expect(
            db.begin(async (tx) => {
              await tx.unsafe(change).simple();
              await tx`SET LOCAL SESSION AUTHORIZATION zooka_approval_reporter`;
              expect(await verifyAggregateReader(tx, approved.digest)).toBe(
                false
              );
              throw new Error("rollback_test_change");
            })
          ).rejects.toThrow("rollback_test_change");
        }
        expect(await verifyAggregateReader(reader, approved.digest)).toBe(true);
        await run(
          'CREATE POLICY unexpected_restriction ON public."AgentApproval" AS RESTRICTIVE FOR SELECT TO PUBLIC USING (false)'
        );
        expect(await verifyAggregateReader(reader, approved.digest)).toBe(
          false
        );
        const [drift] =
          await reader`SELECT zooka_monitor.overdue_approvals_24h() AS total`;
        expect(drift.total).toBeNull();
        resetOwnerAlertsForTest();
        expect(await checkStaleApprovals(NOW, 0)).toEqual({
          status: "failed",
          count: null,
        });
        expect(receipts).toHaveLength(1);
      } finally {
        await reader.end({ timeout: 3 });
        await db.end({ timeout: 3 });
        vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", undefined);
      }
    }, 30_000);
  }
);
