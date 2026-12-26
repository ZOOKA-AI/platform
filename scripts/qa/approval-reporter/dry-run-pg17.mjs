// Isolated GitHub Actions QA only. This is not a migration executor or a
// hosted acceptance path. Refuse before connecting unless ALL CI guard
// conditions hold, then verify the freshly created disposable DB before DDL.
import {
  deepStrictEqual,
  match,
  ok,
  rejects,
  strictEqual,
} from "node:assert/strict";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

const FIXTURE_URL = "postgresql://ci:ci@127.0.0.1:5432/approval_reporter_qa";
const WORKFLOW = "QA migration and reporter PG17";
const DB = "approval_reporter_qa";
const guard = () => {
  const env = process.env;
  strictEqual(env.GITHUB_ACTIONS, "true");
  strictEqual(env.RUNNER_ENVIRONMENT, "github-hosted");
  strictEqual(env.GITHUB_REPOSITORY?.toLowerCase(), "zooka-ai/platform");
  strictEqual(env.GITHUB_WORKFLOW, WORKFLOW);
  strictEqual(env.GITHUB_JOB, "reporter");
  match(env.GITHUB_RUN_ID ?? "", /^[1-9][0-9]*$/);
  strictEqual(env.ZOOKA_APPROVAL_REPORTER_DISPOSABLE, "1");
  strictEqual(env.ZOOKA_APPROVAL_REPORTER_DATABASE_URL, FIXTURE_URL);
  // Prevent ambient PostgreSQL identity/transport/options from redirecting the
  // explicitly local fixture or changing its intended session defaults.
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
    strictEqual(env[name] ?? "", "");
  }
  ok(env.GITHUB_WORKSPACE);
  strictEqual(realpathSync(process.cwd()), realpathSync(env.GITHUB_WORKSPACE));
};

try {
  guard();
} catch {
  console.error(
    "QA approval reporter refused: disposable CI guard not satisfied"
  );
  process.exit(2);
}

const root = realpathSync(process.cwd());
const sqlMigration = readFileSync(
  join(root, "lib/db/migrations/pending/0093_approval_alert_monitor.sql"),
  "utf8"
);
const evidence = [];
let stage = "fresh_disposable_pg17_identity";
const record = (test, detail = null) => {
  const item = { test, status: "pass", detail };
  evidence.push(item);
  console.log(JSON.stringify(item));
};
const pg = postgres(FIXTURE_URL, {
  host: "127.0.0.1",
  port: 5432,
  database: DB,
  username: "ci",
  password: "ci",
  max: 1,
  prepare: false,
  ssl: false,
  connect_timeout: 5,
  idle_timeout: 0,
  max_lifetime: 0,
  onnotice: () => undefined,
});
// No operations against a database whose identity/initial state is uncertain.
async function verifyFreshFixture() {
  const [identity] = await pg`
    SELECT current_database() AS db, current_user AS role,
      current_setting('server_version_num')::int AS version,
      current_setting('server_version') AS display
  `;
  strictEqual(identity.db, DB);
  strictEqual(identity.role, "ci");
  ok(identity.version >= 170_000 && identity.version < 180_000);
  const [admins] = await pg`
    SELECT count(*)::int AS n FROM pg_roles
      WHERE rolname=current_user AND rolsuper AND rolcreatedb AND rolcreaterole
  `;
  strictEqual(admins.n, 1); // fixture-only administrator, not reporting principal
  const databases = await pg`
    SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname
  `;
  deepStrictEqual(
    databases.map((r) => r.datname),
    [DB, "postgres"].sort()
  );
  const [roles] = await pg`
    SELECT count(*)::int AS n FROM pg_roles WHERE rolname LIKE 'zooka_%'
  `;
  strictEqual(roles.n, 0);
  const [relations] = await pg`
    SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname NOT IN ('pg_catalog','pg_toast','information_schema')
      AND n.nspname !~ '^pg_(temp|toast_temp)_'
      AND c.relkind IN ('r','p','v','m','f','S')
  `;
  strictEqual(relations.n, 0);
  return identity.display;
}
async function apply(name) {
  const body = readFileSync(join(root, "lib/db/migrations", name), "utf8");
  for (const statement of body.split("--> statement-breakpoint")) {
    if (statement.trim()) {
      await pg.unsafe(statement, [], { prepare: false }).simple();
    }
  }
}
async function transactionDraft() {
  await pg.begin(async (tx) => {
    await tx.unsafe(sqlMigration, [], { prepare: false }).simple();
  });
}
const runSql = (statement) =>
  pg.unsafe(statement, [], { prepare: false }).simple();
async function expectDenied(statement) {
  await rejects(runSql(statement), (error) => error?.code === "42501");
}
const safeDraftDenial = (expected) => (error) =>
  error?.code === "P0001" && error?.message === expected;

try {
  const version = await verifyFreshFixture();

  stage = "actual_commander_migrations";
  for (const name of [
    "0027_agent_command_center.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0030_agent_rls_policies.sql",
    "pending/0031_tenant_runtime_role.sql",
  ]) {
    await apply(name);
  }
  record("actual commander schema + forced tenant RLS created", version);

  stage = "public_relation_scope_refusal";
  await runSql(
    "CREATE TABLE public.qa_unrelated_private (private_text text); GRANT SELECT ON public.qa_unrelated_private TO PUBLIC"
  );
  await rejects(
    transactionDraft(),
    safeDraftDenial("approval_reporter_excess_relation_privilege")
  );
  const [roleAfterRelation] =
    await pg`SELECT count(*)::int AS n FROM pg_roles WHERE rolname='zooka_approval_reporter'`;
  strictEqual(roleAfterRelation.n, 0);
  record("PUBLIC relation exposure rejects atomically; no reporter role left");
  await runSql("REVOKE SELECT ON public.qa_unrelated_private FROM PUBLIC");

  stage = "public_callable_scope_refusal";
  await runSql(
    "CREATE FUNCTION public.qa_inert_demo_routine() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'"
  );
  await rejects(
    transactionDraft(),
    safeDraftDenial("approval_reporter_unreviewed_callable_routine")
  );
  const [roleAfterFunction] =
    await pg`SELECT count(*)::int AS n FROM pg_roles WHERE rolname='zooka_approval_reporter'`;
  strictEqual(roleAfterFunction.n, 0);
  record("PUBLIC callable definer rejects atomically; no reporter role left");
  await runSql(
    "REVOKE EXECUTE ON FUNCTION public.qa_inert_demo_routine() FROM PUBLIC"
  );

  stage = "repeat_role_draft";
  await transactionDraft();
  await transactionDraft();
  record("draft applies twice without credential or policy widening");

  stage = "restricted_nologin_role";
  const [attributes] = await pg`
    SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
    FROM pg_roles WHERE rolname='zooka_approval_reporter'
  `;
  ok(attributes);
  strictEqual(Object.values(attributes).some(Boolean), false);
  record(
    "role attributes deny login until separately provisioned, inheritance and privileged capabilities",
    { ...attributes }
  );

  stage = "effective_aggregate_two_workspaces";
  const a = "10000000-0000-4000-8000-000000000001";
  const b = "20000000-0000-4000-8000-000000000002";
  const [task] =
    await pg`INSERT INTO "AgentTask" ("organizationId",title,instruction)
    VALUES (${a},'fixture','fixture') RETURNING id`;
  const fixed = Date.parse("2026-12-26T12:00:00.000Z");
  async function approval(org, date, taskId = null, status = "pending") {
    const stamp = new Date(date).toISOString();
    await pg`INSERT INTO "AgentApproval" ("organizationId","taskId",reason,status,"createdAt")
      VALUES (${org},${taskId},'fixture-only private text',${status},${stamp}::text::timestamp)`;
  }
  await approval(a, fixed - 86_400_000);
  await approval(b, fixed - 86_400_001);
  await approval(b, fixed - 86_399_999);
  await approval(a, fixed - 86_400_100, task.id);
  await approval(a, fixed - 10, task.id, "approved");
  // SET ROLE is a fixture-only method of testing a NOLOGIN effective role.
  // It is not a deployed login or credential provision.
  await runSql("SET ROLE zooka_approval_reporter");
  const cutoff = new Date(fixed - 86_400_000).toISOString();
  const [aggregate] = await pg`
    SELECT count(*)::int AS n FROM public."AgentApproval" a
    WHERE a.status='pending' AND a."createdAt" <= ${cutoff}::text::timestamp
      AND (a."taskId" IS NULL OR NOT EXISTS (
        SELECT 1 FROM public."AgentApproval" newer
        WHERE newer."organizationId"=a."organizationId" AND newer."taskId"=a."taskId"
          AND (newer."createdAt",newer.id)>(a."createdAt",a.id)
      ))
  `;
  strictEqual(aggregate.n, 2);
  record("cross-workspace effective report is aggregate only", {
    syntheticCount: aggregate.n,
  });

  stage = "exact_column_grants";
  const cols = await pg`
    SELECT attname FROM pg_attribute WHERE attrelid='public."AgentApproval"'::regclass
        AND attnum>0 AND NOT attisdropped
        AND has_column_privilege(current_user,attrelid,attnum,'SELECT') ORDER BY attname
  `;
  const accessible = cols.map((r) => r.attname);
  deepStrictEqual(
    accessible,
    ["createdAt", "id", "organizationId", "status", "taskId"].sort()
  );
  record("exact five-column read grant", accessible);

  stage = "denied_private_read_mutation_routine";
  for (const query of [
    'SELECT reason FROM "AgentApproval"',
    'SELECT "requestedBy" FROM "AgentApproval"',
    'SELECT "decidedBy" FROM "AgentApproval"',
    'SELECT "decidedAt" FROM "AgentApproval"',
    'SELECT * FROM "AgentTask"',
    'SELECT * FROM "AgentDecision"',
    "SELECT * FROM public.qa_unrelated_private",
    "INSERT INTO \"AgentApproval\" (reason) VALUES ('fixture')",
    "UPDATE \"AgentApproval\" SET status='approved'",
    'DELETE FROM "AgentApproval"',
    'TRUNCATE "AgentApproval"',
    "SELECT public.qa_inert_demo_routine()",
  ]) {
    await expectDenied(query);
  }
  record("12 private data, mutation and routine calls denied", {
    probeCount: 12,
  });

  stage = "reporting_rls_active";
  const [rls] =
    await pg`SELECT row_security_active('public."AgentApproval"'::regclass) AS active`;
  strictEqual(rls.active, true);
  record("RLS stays active for reporting principal");

  stage = "existing_runtime_tenant_isolation";
  await runSql("RESET ROLE; SET ROLE zooka_runtime");
  await pg`SELECT set_config('app.organization_id',${a},false)`;
  const [own] = await pg`SELECT count(*)::int AS n FROM "AgentApproval"`;
  strictEqual(own.n, 3);
  await pg`SELECT set_config('app.organization_id',${b},false)`;
  const [other] = await pg`SELECT count(*)::int AS n FROM "AgentApproval"`;
  strictEqual(other.n, 2);
  record("runtime tenant A/B still see only their own fixture rows", {
    a: own.n,
    b: other.n,
  });

  stage = "approval_status_untouched";
  await runSql("RESET ROLE; RESET app.organization_id");
  const [pending] =
    await pg`SELECT count(*)::int AS n FROM "AgentApproval" WHERE status='pending'`;
  strictEqual(pending.n, 4);
  record("approval rows unchanged; no implicit decision");

  stage = "reversal_preserves_fixture_data";
  await runSql(
    'DROP POLICY approval_reporter_select ON public."AgentApproval"; REVOKE SELECT(id,"taskId","organizationId",status,"createdAt") ON public."AgentApproval" FROM zooka_approval_reporter; REVOKE USAGE ON SCHEMA public FROM zooka_approval_reporter; DROP ROLE zooka_approval_reporter'
  );
  const [remaining] = await pg`SELECT count(*)::int AS n FROM "AgentApproval"`;
  const [removedRole] =
    await pg`SELECT count(*)::int AS n FROM pg_roles WHERE rolname='zooka_approval_reporter'`;
  strictEqual(remaining.n, 5);
  strictEqual(removedRole.n, 0);
  record("reversal removed dedicated ACL and preserved all five approval rows");
  strictEqual(evidence.length, 12);
  const result = {
    mode: "disposable-github-actions-postgresql17",
    databaseVersion: version,
    realExternalNetwork: false,
    realCredentials: false,
    runId: process.env.GITHUB_RUN_ID,
    result: "pass",
    stageCount: evidence.length,
    results: evidence,
  };
  writeFileSync(
    join(root, "approval-reporter-pg17-evidence.json"),
    `${JSON.stringify(result, null, 2)}\n`
  );
  console.log(
    "PASS PostgreSQL 17 approval reporter: 12/12 evidence stages; 12 permission-denial probes; NOLOGIN fixture reversed."
  );
} catch (error) {
  // Never reveal query text, values, URLs or driver exception messages.
  const code =
    typeof error?.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)
      ? error.code
      : "fixture_assertion_failed";
  console.error(
    JSON.stringify({
      status: "failed",
      stage,
      code,
      stagesPassed: evidence.length,
    })
  );
  process.exitCode = 1;
} finally {
  await pg.end({ timeout: 5 });
}
