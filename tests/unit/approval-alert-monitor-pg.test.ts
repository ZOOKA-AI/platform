import { execFile } from "node:child_process";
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
  approvalReminderBody,
  REMINDER_ROUTINE_OK,
  verifyPreviewReminderMode,
  verifyReminderOutbox,
} from "@/lib/db/approval-reminder.mjs";
import {
  approvalReminderReceipts,
  reconcileUndeliveredReminder,
} from "@/lib/ops/approval-alert-store";
import {
  checkStaleApprovals,
  resetOwnerAlertsForTest,
} from "@/lib/ops/owner-alerts";
import { previewAggregateDraft } from "../../scripts/qa/approval-reporter/preview-aggregate-draft.mjs";

import {
  reminderHandoverDraft,
  reminderOutboxDraft,
} from "../../scripts/qa/approval-reporter/reminder-outbox-draft.mjs";

// Exercise the actual authenticated HTTP handler and monitor. Its independent
// queue/evolution jobs have no work in the approval database fixture.
vi.mock("@/lib/agents/scheduler", () => ({
  runScheduler: async () => ({ ran: true }),
  schedulerConfig: () => ({ batchSize: 1 }),
}));
vi.mock("@/lib/agents/run-owned-task", () => ({ runOwnedTask: vi.fn() }));
vi.mock("@/lib/evolution/daily-trigger", () => ({
  evolutionWorkspaces: () => [],
  enqueueDailyEvolution: async () => [],
  findPreviousPendingEvolution: async () => [],
}));
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => {
    throw new Error("no_fixture_stuck_tasks");
  },
}));

import { GET as schedulerGet } from "@/app/api/agents/scheduler/route";

const FIXTURE = "postgresql://ci:ci@127.0.0.1:5432/approval_reporter_qa";
const RUNTIME_DB = "approval_monitor_runtime_qa";
const BASE = `postgresql://ci:ci@127.0.0.1:5432/${RUNTIME_DB}`;
const REPORTER = `postgresql://zooka_approval_reporter:fixture-only@127.0.0.1:5432/${RUNTIME_DB}`;
const PLATFORM = `postgresql://zooka_platform:fixture-only@127.0.0.1:5432/${RUNTIME_DB}`;
const NOW = new Date("2026-12-26T12:00:00Z");
const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "fixture-workspace-b";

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
    let loseResponse = false;
    let acceptanceHeader: "match" | "wrong" | "missing" = "match";
    let omitAckOnce = false;
    let negativeHeader: "match" | "wrong" | "both" = "match";
    const deliveredCount = async () =>
      (
        await pg`SELECT count(*)::int AS n FROM qa_relay_inbox WHERE delivered`
      )[0].n;
    async function startReceiver(port = 0) {
      receiver = createServer(async (request, response) => {
        const key = String(request.headers["idempotency-key"]);
        if (
          request.headers["idempotency-key"] &&
          request.headers["x-zooka-test-auth"] !== "isolated-receiver-only"
        ) {
          response.writeHead(403).end();
          return;
        }
        if (request.method === "HEAD") {
          const [record] =
            await pg`SELECT delivered FROM qa_relay_inbox WHERE key=${key}`;
          if (record?.delivered === false) {
            response.setHeader(
              "X-Zooka-Final-Non-Delivery",
              negativeHeader === "wrong" ? "wrong" : key
            );
          }
          if (record?.delivered || negativeHeader === "both") {
            response.setHeader("X-Zooka-Durably-Accepted", key);
          }
          response.writeHead(record ? 200 : 404).end();
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
          chunks.push(chunk);
        }
        receipts.push({
          key,
          body: JSON.parse(Buffer.concat(chunks).toString()),
          auth: request.headers["x-zooka-test-auth"] as string | undefined,
        });
        if (receiverStatus === 204 && request.headers["idempotency-key"]) {
          await pg`INSERT INTO qa_relay_inbox VALUES (${key}) ON CONFLICT DO NOTHING`;
          const [journal] =
            await pg`SELECT delivered FROM qa_relay_inbox WHERE key=${key}`;
          if (!journal.delivered) {
            response.writeHead(409).end();
            return;
          }
          if (omitAckOnce) {
            omitAckOnce = false;
          } else if (acceptanceHeader !== "missing") {
            response.setHeader(
              "X-Zooka-Durably-Accepted",
              acceptanceHeader === "match" ? key : "wrong"
            );
          }
        }
        if (loseResponse) {
          request.socket.destroy(); // Committed downstream, response lost.
        } else {
          response.writeHead(receiverStatus).end();
        }
      });
      await new Promise<void>((resolve) =>
        receiver?.listen(port, "127.0.0.1", resolve)
      );
      const address = receiver.address();
      if (!address || typeof address === "string") {
        throw new Error("Isolated receiver did not start");
      }
      endpoint = `http://127.0.0.1:${address.port}/qa-owner`;
    }
    const receipts: { body: unknown; auth?: string; key: string }[] = [];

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

      await pg`CREATE TABLE qa_relay_inbox (key text PRIMARY KEY, delivered boolean NOT NULL DEFAULT true)`;
      await startReceiver();
    });

    beforeEach(async () => {
      await pg`DELETE FROM public.approval_alert_delivery`;
      await pg`DELETE FROM public."AgentApproval"`;
      await pg`INSERT INTO public."AgentApproval" ("organizationId", status, reason, "createdAt") VALUES
        (${ORG_A}, 'pending', 'private fixture', ${"2026-12-25T11:00:00Z"}::text::timestamp),
        (${ORG_B}, 'pending', 'private fixture', ${"2026-12-25T13:00:00Z"}::text::timestamp)`;
      receipts.length = 0;
      await pg`DELETE FROM qa_relay_inbox`;
      acceptanceHeader = "match";
      vi.stubEnv("APPROVAL_REMINDER_MODE", "legacy");
      loseResponse = false;
      vi.stubEnv("APPROVAL_REMINDER_RELAY_IDEMPOTENT", "on");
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

    test("default and explicit legacy preserve the aggregate window and tolerate an unkeyed 2xx", async () => {
      vi.stubEnv("APPROVAL_REMINDER_MODE", undefined);
      vi.stubEnv("APPROVAL_REMINDER_RELAY_IDEMPOTENT", undefined);
      vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", undefined);
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "sent",
        count: 1,
      });
      vi.stubEnv("APPROVAL_REMINDER_MODE", "legacy");
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "throttled",
        count: 1,
      });
      expect(receipts).toHaveLength(1);
      expect(receipts[0].key).toBe("undefined");
      expect(
        await checkStaleApprovals(new Date(NOW.getTime() - 86_400_000), 0)
      ).toEqual({ status: "skipped", count: null });
      resetOwnerAlertsForTest();
      expect(
        await checkStaleApprovals(new Date(NOW.getTime() - 86_400_000), 0)
      ).toEqual({ status: "ok", count: 0 });
    });

    test("an explicitly blank legacy digest fails closed, and the unfenced legacy Preview needs no outbox", async () => {
      vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", "");
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      expect(receipts).toHaveLength(0);
      const platform = postgres(PLATFORM, { max: 1 });
      try {
        expect(
          await verifyPreviewReminderMode(platform, "legacy", undefined)
        ).toBe(true);
      } finally {
        await platform.end();
      }
      vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", undefined);
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "sent",
        count: 1,
      });
    });

    test("a legacy aggregate window cannot authorize a per-approval send", async () => {
      vi.stubEnv("APPROVAL_REMINDER_MODE", "v2");
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "failed",
        count: null,
      });
      expect(receipts).toHaveLength(0);
      expect(
        await pg`SELECT alert_key FROM public.approval_alert_delivery`
      ).toHaveLength(0);
    });

    test("the legacy aggregate observation rejects missing or widened reporter access", async () => {
      vi.stubEnv("ALERT_WEBHOOK_URL", "");
      expect(await checkStaleApprovals(NOW, 0)).toEqual({
        status: "logged",
        count: 1,
      });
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
    test("restricted QA preserves tenant policies and deduplicates each effective overdue approval", async () => {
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
      const errorLog = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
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
          await tx.unsafe(reminderOutboxDraft(digest)).simple();
        });
      try {
        // Synthetic equivalents of the pre-existing QA roles and policies.
        await run(`
          CREATE ROLE zooka_primary NOLOGIN NOINHERIT NOBYPASSRLS;
          CREATE ROLE zooka_service NOLOGIN NOINHERIT NOBYPASSRLS;
          GRANT CREATE ON DATABASE approval_restricted_qa TO approval_fixture_migrator;
          ALTER SCHEMA public OWNER TO approval_fixture_migrator;
          CREATE TABLE public."AgentTask" (id uuid PRIMARY KEY, "organizationId" varchar(64) NOT NULL);
          CREATE TABLE public."AgentApproval" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            "taskId" uuid, "organizationId" varchar(64) NOT NULL, status text NOT NULL,
            reason text, "createdAt" timestamp NOT NULL, "decidedAt" timestamp, "decidedBy" text);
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
          "SELECT receipt FROM zooka_reminder.outbox",
          "SELECT zooka_reminder.reminders(NULL,NULL)",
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
        vi.stubEnv("APPROVAL_REMINDER_MODE", "v2");
        vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", approved.digest);
        vi.stubEnv("DATABASE_URL_APPROVAL_REPORTER", login);
        vi.stubEnv(
          "DATABASE_URL_PLATFORM",
          PLATFORM.replace(RUNTIME_DB, isolated)
        );
        for (const role of [...oldRoles, "zooka_platform"]) {
          await expect(
            db.begin(async (tx) => {
              await tx.unsafe(`SET LOCAL ROLE ${role}`);
              await tx`SELECT approval FROM zooka_reminder.outbox`;
            })
          ).rejects.toMatchObject({ code: "42501" });
        }
        await expect(
          db.begin(async (tx) => {
            await tx`SET LOCAL ROLE zooka_platform`;
            await tx`SELECT id FROM public."AgentApproval"`;
          })
        ).rejects.toMatchObject({ code: "42501" });

        let schedulerTime = NOW;
        const check = () => checkStaleApprovals(schedulerTime, 0);
        const failed = { status: "failed", count: null };
        const platform = PLATFORM.replace(RUNTIME_DB, isolated);
        for (const binding of [
          BASE.replace(RUNTIME_DB, isolated),
          `${platform}?statement_timeout=0`,
          PLATFORM,
        ]) {
          vi.stubEnv("DATABASE_URL_PLATFORM", binding);
          expect(await check()).toEqual(failed);
        }
        vi.stubEnv("DATABASE_URL_PLATFORM", platform);
        const handover = (direction: "activate" | "rollback") =>
          db.begin(async (tx) => {
            await tx`SET LOCAL ROLE approval_fixture_migrator`;
            await tx
              .unsafe(reminderHandoverDraft(approved.digest, direction))
              .simple();
          });
        expect(await check()).toEqual(failed);
        await expect(handover("activate")).rejects.toThrow(
          "approval_handover_overdue_backlog"
        );
        await db`UPDATE public."AgentApproval" SET "createdAt"=now() AT TIME ZONE 'UTC'
          WHERE "organizationId"=${ORG_A} AND status='pending' AND "taskId" IS NULL`;
        await db`INSERT INTO public.approval_alert_delivery VALUES ('agent_approvals_pending_24h', now()+interval '30 minutes')`;
        await expect(handover("activate")).rejects.toThrow(
          "handover_window_elapsed"
        );
        await db`UPDATE public.approval_alert_delivery SET next_attempt_at=now()-interval '1s'`;
        await handover("activate");
        await expect(handover("activate")).rejects.toThrow(
          "approval_handover_state_unverified"
        );
        await db`UPDATE public."AgentApproval" SET "createdAt"=now() AT TIME ZONE 'UTC'-interval '25h'
          WHERE "organizationId"=${ORG_A} AND status='pending' AND "taskId" IS NULL`;
        vi.stubEnv("APPROVAL_REMINDER_MODE", "legacy");
        expect(await check()).toEqual(failed);
        vi.stubEnv("APPROVAL_REMINDER_MODE", "v2");
        const previewClient = postgres(platform, { max: 1 });
        try {
          expect(
            await verifyReminderOutbox(previewClient, approved.digest)
          ).toBe(true);
          expect(
            await verifyReminderOutbox(reader, approved.digest).catch(
              () => false
            )
          ).toBe(false);
          expect(
            await verifyPreviewReminderMode(
              previewClient,
              "legacy",
              approved.digest
            )
          ).toBe(false);
          expect(
            await verifyPreviewReminderMode(
              previewClient,
              "v2",
              approved.digest
            )
          ).toBe(true);
          const [result] =
            await db`SELECT count(*)::int AS n FROM zooka_reminder.outbox`;
          expect(result.n).toBe(0);
        } finally {
          await previewClient.end();
        }
        vi.stubEnv("ALERT_WEBHOOK_URL", "");
        expect(await check()).toEqual(failed);
        vi.stubEnv("ALERT_WEBHOOK_URL", endpoint);
        for (const change of [
          "GRANT SELECT ON zooka_reminder.outbox TO zooka_platform",
          "GRANT UPDATE (receipt) ON zooka_reminder.outbox TO zooka_service",
          "ALTER TABLE zooka_reminder.outbox NO FORCE ROW LEVEL SECURITY",
          "ALTER TABLE zooka_reminder.outbox SET UNLOGGED",
          "ALTER TABLE zooka_reminder.outbox DROP CONSTRAINT outbox_approval_fkey",
          'ALTER TABLE zooka_reminder.outbox DROP CONSTRAINT outbox_approval_fkey, ADD FOREIGN KEY (approval) REFERENCES public."AgentApproval"(id) ON DELETE RESTRICT',
          'ALTER TABLE zooka_reminder.outbox DROP CONSTRAINT outbox_approval_fkey, ADD FOREIGN KEY (receipt) REFERENCES public."AgentApproval"(id) ON DELETE CASCADE NOT VALID',
          'ALTER TABLE zooka_reminder.outbox DROP CONSTRAINT outbox_approval_fkey, ADD FOREIGN KEY (approval) REFERENCES public."AgentTask"(id) ON DELETE CASCADE',
          'ALTER TABLE zooka_reminder.outbox DROP CONSTRAINT outbox_approval_fkey, ADD FOREIGN KEY (approval) REFERENCES public."AgentApproval"(id) ON DELETE CASCADE NOT VALID',
          "ALTER TABLE zooka_reminder.outbox DISABLE TRIGGER ALL",
          "ALTER POLICY service_outbox ON zooka_reminder.outbox USING (false)",
          "GRANT USAGE ON SCHEMA zooka_reminder TO zooka_runtime",
          "GRANT EXECUTE ON FUNCTION zooka_reminder.reminders(uuid[],uuid) TO PUBLIC",
          "GRANT zooka_runtime TO zooka_platform",
          "ALTER FUNCTION zooka_reminder.reminders(uuid[],uuid) SECURITY INVOKER",
        ]) {
          await expect(
            db.begin(async (tx) => {
              await tx.unsafe(change);
              await tx`SET LOCAL SESSION AUTHORIZATION zooka_platform`;
              await tx`SET LOCAL search_path=pg_catalog,pg_temp`;
              const [scope] = await tx.unsafe(
                `SELECT ${REMINDER_ROUTINE_OK} AS valid`,
                [approvalReminderBody(approved.digest)]
              );
              expect(scope.valid).toBe(false);
              throw new Error("rollback_drift");
            })
          ).rejects.toThrow("rollback_drift");
        }
        // Commit drift so the scheduler's independent connections see it.
        await run(
          "ALTER POLICY service_outbox ON zooka_reminder.outbox USING (false)"
        );
        expect(await check()).toEqual(failed);
        await expect(
          db.begin(async (tx) => {
            await tx`SET LOCAL SESSION AUTHORIZATION zooka_platform`;
            await tx`SELECT zooka_reminder.reminders(NULL,NULL)`;
          })
        ).rejects.toThrow("approval_reminder_scope_unverified");
        await run(
          "ALTER POLICY service_outbox ON zooka_reminder.outbox USING (session_user='zooka_platform') WITH CHECK (session_user='zooka_platform')"
        );
        // Even a UUID-returning replacement routine must never supply a network key.
        const replaceRoutine = (body: string) =>
          run(`CREATE OR REPLACE FUNCTION zooka_reminder.reminders(accepted uuid[], retire uuid)
          RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=on
          AS $reminder$${body}$reminder$`);
        await replaceRoutine(
          "BEGIN RETURN jsonb_build_object('receipts',ARRAY[gen_random_uuid()],'more',false); END"
        );
        expect(await check()).toEqual(failed);
        await expect(draft(approved.digest)).rejects.toThrow(
          "approval_reminder_contract_unverified"
        );
        await replaceRoutine(approvalReminderBody(approved.digest));
        vi.stubEnv("APPROVAL_REMINDER_RELAY_IDEMPOTENT", "");
        expect(await check()).toEqual(failed);
        vi.stubEnv("APPROVAL_REMINDER_RELAY_IDEMPOTENT", "on");
        vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", "idempotency-key");
        expect(await check()).toEqual(failed);
        vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", "x-zooka-test-auth");
        expect(receipts).toHaveLength(0);
        expect(await db`SELECT * FROM zooka_reminder.outbox`).toHaveLength(0);

        await db.begin(async (tx) => {
          await tx`LOCK TABLE zooka_reminder.outbox IN ACCESS EXCLUSIVE MODE`;
          expect(await check()).toEqual(failed);
        });
        expect(receipts).toHaveLength(0);
        const results = await Promise.all([check(), check()]);
        expect(results.map((r) => r.status).sort()).toEqual([
          "sent",
          "throttled",
        ]);
        expect(
          await db`SELECT isfinite(next_attempt_at) AS finite FROM public.approval_alert_delivery`
        ).toEqual([{ finite: true }]);
        const keyA = receipts[0].key;
        expect(keyA).toMatch(/^approval-24h-[0-9a-f-]{36}$/);
        // B crosses the threshold while A is still pending, within the old
        // global cooldown. Accept B at the relay and lose its HTTP response.
        await db`UPDATE public."AgentApproval" SET "createdAt"=now() AT TIME ZONE 'UTC'-interval '25h'
          WHERE "organizationId"=${ORG_B} AND status='pending'`;
        loseResponse = true;
        expect(await check()).toEqual({ status: "failed", count: 2 });
        const keyB = receipts[1].key;
        expect(keyB).not.toBe(keyA);
        expect(await deliveredCount()).toBe(2);
        resetOwnerAlertsForTest();
        expect(await check()).toEqual({ status: "throttled", count: 2 });
        const expireLease =
          () => db`UPDATE zooka_reminder.outbox SET retry_at=statement_timestamp()-interval '1 second'
          WHERE retry_at IS NOT NULL`;
        await expireLease();
        const port = Number(new URL(endpoint).port);
        if (!receiver) {
          throw new Error("missing_receiver");
        }
        await new Promise<void>((resolve) => receiver?.close(() => resolve()));
        await startReceiver(port);
        loseResponse = false;
        receiverStatus = 503;
        expect(await check()).toEqual({ status: "failed", count: 2 });
        await expireLease();
        receiverStatus = 204;
        for (const invalid of ["missing", "wrong"] as const) {
          acceptanceHeader = invalid;
          expect(await check()).toEqual({ status: "failed", count: 2 });
          expect(
            await db`SELECT receipt FROM zooka_reminder.outbox WHERE retry_at IS NOT NULL`
          ).toHaveLength(1);
          await expireLease();
        }
        acceptanceHeader = "match";
        expect(await check()).toEqual({ status: "sent", count: 2 });
        expect(receipts.map((r) => r.key)).toEqual([
          keyA,
          keyB,
          keyB,
          keyB,
          keyB,
          keyB,
        ]);
        expect(await deliveredCount()).toBe(2);
        for (const receipt of receipts) {
          expect(receipt.auth).toBe("isolated-receiver-only");
          expect(receipt.body).toEqual({
            event: "agent_approvals_pending_24h",
            count: 1,
            thresholdHours: 24,
            text: expect.stringContaining("last check"),
          });
        }
        const logs = JSON.stringify(errorLog.mock.calls);
        const wire = JSON.stringify(receipts);
        for (const row of await db`SELECT id,"organizationId",reason FROM public."AgentApproval"`) {
          for (const value of [row.id, row.organizationId, row.reason]) {
            expect(wire).not.toContain(value);
            expect(logs).not.toContain(value);
          }
        }
        expect(logs).not.toContain("isolated-receiver-only");
        for (const row of await db`SELECT receipt,retry_at FROM zooka_reminder.outbox`) {
          expect(logs).not.toContain(row.receipt);
          expect(row.retry_at).toBeNull();
        }
        // Migration replay and a process restart retain both terminal receipts.
        await draft(approved.digest);
        await db.begin(async (tx) => {
          await tx`SET LOCAL SESSION AUTHORIZATION zooka_service`;
          expect(
            await tx`SELECT receipt FROM zooka_reminder.outbox`
          ).toHaveLength(0);
        });
        // Expire every outstanding DB lease; advance the scheduler clock as well.
        await expireLease();
        resetOwnerAlertsForTest();
        schedulerTime = new Date(NOW.getTime() + 31 * 60_000);
        expect(await check()).toEqual({ status: "throttled", count: 2 });
        expect(receipts).toHaveLength(6);
        // A second request in A gets its own receipt. A decision during the
        // retry interval makes it ineligible even after that interval expires.
        const [third] =
          await db`INSERT INTO public."AgentApproval" ("organizationId",status,"createdAt")
          VALUES (${ORG_A},'pending',now() AT TIME ZONE 'UTC'-interval '25h') RETURNING id`;
        receiverStatus = 503;
        expect(await check()).toEqual({ status: "failed", count: 3 });
        expect([keyA, keyB]).not.toContain(receipts[6].key);
        expect(JSON.stringify(receipts[6])).not.toContain(third.id);
        // One later attempt committed, but its response never reached the sender.
        await expireLease();
        receiverStatus = 204;
        loseResponse = true;
        expect(await check()).toEqual({ status: "failed", count: 3 });
        loseResponse = false;
        await db`UPDATE public."AgentApproval" SET status='approved' WHERE id=${third.id}`;
        await expireLease();
        receiverStatus = 204;
        expect(await check()).toEqual({ status: "throttled", count: 2 });
        expect(receipts).toHaveLength(8);
        expect(await deliveredCount()).toBe(3);
        expect(await snapshot()).toEqual(approved);
        await db.begin(async (tx) => {
          await tx`SET LOCAL SESSION AUTHORIZATION zooka_approval_reporter`;
          expect(await verifyAggregateReader(tx, approved.digest)).toBe(true);
        });
        // Drain 32 of 41 in one authenticated route pass, then the remaining 9.
        await db`INSERT INTO public."AgentApproval" ("organizationId",status,"createdAt")
          SELECT ${ORG_B},'pending',now() AT TIME ZONE 'UTC'-interval '25h' FROM generate_series(1,41)`;
        vi.stubEnv("SCHEDULER_TOKEN", "synthetic-scheduler-only");
        resetOwnerAlertsForTest();
        omitAckOnce = true;
        const runLog = vi
          .spyOn(console, "info")
          .mockImplementation(() => undefined);
        try {
          const response = await schedulerGet(
            new Request("http://localhost/api/agents/scheduler", {
              headers: { "x-scheduler-token": "synthetic-scheduler-only" },
            })
          );
          expect(response.status).toBe(200);
          expect((await response.json()).approvalCheck).toEqual({
            status: "incomplete",
            count: 43,
            failed: true,
          });
          expect(
            JSON.parse(String(runLog.mock.calls.at(-1)?.[0]))
          ).toMatchObject({
            approvalCheck: { status: "incomplete", count: 43, failed: true },
          });
        } finally {
          runLog.mockRestore();
        }
        resetOwnerAlertsForTest();
        expect(await deliveredCount()).toBe(35);
        expect(await check()).toEqual({ status: "sent", count: 43 });
        // Retry the ambiguous POST from the capped pass with its original key.
        await expireLease();
        expect(await check()).toEqual({ status: "sent", count: 43 });
        expect(await deliveredCount()).toBe(44);
        await expect(handover("rollback")).rejects.toThrow(
          "approval_handover_overdue_backlog"
        );
        await db`UPDATE public."AgentApproval" SET status='approved' WHERE status='pending'`;
        // A decided approval with an ambiguous receipt still blocks handover.
        await expect(handover("rollback")).rejects.toThrow(
          "handover_no_unsettled"
        );
        // Private reconciliation confirms the exact previously committed key
        // without posting a message for a request that has since been decided.
        const retiredKey = receipts[6].key;
        expect(
          await pg`SELECT FROM qa_relay_inbox WHERE key=${retiredKey}`
        ).toHaveLength(1);
        const retiredReceipt = retiredKey.slice("approval-24h-".length);
        expect(await approvalReminderReceipts([retiredReceipt])).toEqual({
          receipts: [retiredReceipt],
          more: false,
        });
        await db`DELETE FROM public."AgentApproval" WHERE id=${third.id}`;
        expect(
          await db`SELECT receipt FROM zooka_reminder.outbox WHERE approval=${third.id}`
        ).toHaveLength(0);
        expect(
          await db`SELECT receipt FROM zooka_reminder.outbox`
        ).toHaveLength(43);
        // A cascade between durable relay acceptance and a batch ack must
        // not roll back the ack of another workspace's surviving mapping.
        const newApprovals =
          await db`INSERT INTO public."AgentApproval" ("organizationId",status,"createdAt")
          VALUES (${ORG_A},'pending',now() AT TIME ZONE 'UTC'-interval '25h'),
                 (${ORG_B},'pending',now() AT TIME ZONE 'UTC'-interval '25h') RETURNING id`;
        const leased = await approvalReminderReceipts(null);
        expect(leased.receipts).toHaveLength(2);
        for (const receipt of leased.receipts) {
          const key = `approval-24h-${receipt}`;
          const ack = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Idempotency-Key": key,
              "x-zooka-test-auth": "isolated-receiver-only",
            },
            body: "{}",
          });
          expect(ack.headers.get("X-Zooka-Durably-Accepted")).toBe(key);
        }
        await db`DELETE FROM public."AgentApproval" WHERE id=${newApprovals[0].id}`;
        expect(
          (await approvalReminderReceipts(leased.receipts)).receipts
        ).toHaveLength(1);
        const [survivor] =
          await db`SELECT retry_at FROM zooka_reminder.outbox WHERE approval=${newApprovals[1].id}`;
        expect(survivor.retry_at).toBeNull();
        await db`UPDATE public."AgentApproval" SET status='approved' WHERE id=${newApprovals[1].id}`;
        // A claim with a permanent negative relay verdict can be retired
        // without clearing another receipt or changing the approval decision.
        const [negative] =
          await db`INSERT INTO public."AgentApproval" ("organizationId",status,"createdAt",reason)
          VALUES (${ORG_B},'pending',now() AT TIME ZONE 'UTC'-interval '25h','private negative fixture') RETURNING id`;
        receiverStatus = 503;
        expect(await check()).toEqual({ status: "failed", count: 1 });
        const key = receipts.at(-1)?.key ?? "";
        const mapping = () =>
          db`SELECT receipt,retry_at,retired_at FROM zooka_reminder.outbox WHERE approval=${negative.id}`;
        const decision = () =>
          db`SELECT * FROM public."AgentApproval" WHERE id=${negative.id}`;
        const retryCount = receipts.length;
        const [claim] = await mapping();
        expect(claim.receipt).toBe(key.slice("approval-24h-".length));
        await expect(reconcileUndeliveredReminder(key)).rejects.toThrow(
          "non_delivery_unverified"
        );
        expect(await mapping()).toEqual([claim]);
        // A final tombstone is distinct from an absent journal entry. Even
        // with this evidence an expired, still-pending request stays intact.
        await pg`INSERT INTO qa_relay_inbox (key,delivered) VALUES (${key},false)`;
        await expireLease();
        await expect(reconcileUndeliveredReminder(key)).rejects.toThrow(
          "retirement_ineligible"
        );
        expect((await decision())[0].status).toBe("pending");
        await db`UPDATE public."AgentApproval" SET status='rejected',"decidedAt"=now(),"decidedBy"='fixture reviewer'
          WHERE id=${negative.id}`;
        const reviewed = await decision();
        await db`UPDATE zooka_reminder.outbox SET retry_at=now()+interval '5 minutes' WHERE approval=${negative.id}`;
        await expect(reconcileUndeliveredReminder(key)).rejects.toThrow(
          "retirement_ineligible"
        );
        await expireLease();
        const expired = await mapping();
        for (const invalid of ["wrong", "both"] as const) {
          negativeHeader = invalid;
          await expect(reconcileUndeliveredReminder(key)).rejects.toThrow(
            "non_delivery_unverified"
          );
          expect(await mapping()).toEqual(expired);
        }
        negativeHeader = "match";
        await expect(handover("rollback")).rejects.toThrow(
          "handover_no_unsettled"
        );
        // Drive the documented operator entry point with its key on stdin.
        await new Promise<void>((resolve, reject) => {
          const child = execFile(
            process.execPath,
            [
              "--require",
              "./scripts/selfhost/preload.cjs",
              "--import",
              "tsx",
              "scripts/qa/approval-reporter/reconcile-undelivered.ts",
              "--senders-drained",
            ],
            { timeout: 10_000 },
            (error, stdout) => {
              if (error) {
                reject(error);
                return;
              }
              if (stdout.trim() !== "approval_reminder_retirement_confirmed") {
                reject(new Error("unexpected_cli_result"));
                return;
              }
              resolve();
            }
          );
          child.stdin?.end(key);
        });
        const [terminal] = await mapping();
        expect(terminal.receipt).toBe(claim.receipt);
        expect(terminal.retry_at).toBeNull();
        expect(terminal.retired_at).toBeInstanceOf(Date);
        await reconcileUndeliveredReminder(key);
        expect(await mapping()).toEqual([terminal]);
        expect(await decision()).toEqual(reviewed);
        expect(receipts).toHaveLength(retryCount);
        expect(
          (await approvalReminderReceipts([claim.receipt])).receipts
        ).toEqual([]);
        receiverStatus = 204;
        await handover("rollback");
        const rollbackClient = postgres(platform, { max: 1 });
        try {
          expect(
            await verifyPreviewReminderMode(
              rollbackClient,
              "legacy",
              approved.digest
            )
          ).toBe(true);
          expect(
            await verifyPreviewReminderMode(
              rollbackClient,
              "v2",
              approved.digest
            )
          ).toBe(false);
        } finally {
          await rollbackClient.end();
        }
        expect(await check()).toEqual(failed);
        vi.stubEnv("APPROVAL_REMINDER_MODE", "legacy");
        await db`INSERT INTO public."AgentApproval" ("organizationId",status,"createdAt") VALUES
          (${ORG_A},'pending',now() AT TIME ZONE 'UTC'-interval '25h')`;
        expect(await check()).toEqual({ status: "sent", count: 1 });
        vi.stubEnv("APPROVAL_REMINDER_MODE", "v2");
        const attemptsBeforeDrift = receipts.length;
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
        await expect(
          db.begin(async (tx) => {
            await tx`SET LOCAL SESSION AUTHORIZATION zooka_platform`;
            await tx`SELECT zooka_reminder.reminders(NULL,NULL)`;
          })
        ).rejects.toThrow("approval_reminder_scope_unverified");
        expect(receipts).toHaveLength(attemptsBeforeDrift);
      } finally {
        errorLog.mockRestore();
        await reader.end({ timeout: 3 });
        await db.end({ timeout: 3 });
        vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", undefined);
      }
    }, 60_000);
  }
);
