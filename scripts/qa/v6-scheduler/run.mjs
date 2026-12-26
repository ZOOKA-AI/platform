import "./db-only.cjs";
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { appendFileSync } from "node:fs";
import tenantClient from "../../../lib/db/tenant-client.ts";
import { automaticPasses, verifyRuns, verifyTasks } from "./cycles.mjs";
import { checkNoSpend, verifyDebit } from "./debit.mjs";
import { db, head, prepare, seed, verifyIsolation } from "./fixture.mjs";

const approvals = () => db`select * from "AgentApproval" order by id`;
try {
  const connections = await prepare();
  process.env.DATABASE_URL_TENANT = connections.DATABASE_URL_TENANT;
  process.env.TENANT_RLS_ENABLED = connections.TENANT_RLS_ENABLED;
  const fixture = await seed(db);
  const { principals, holds } = fixture;
  const initial = await approvals();
  strictEqual(initial.length, holds.length);
  for (const hold of holds) {
    const approval = initial.find((a) => a.taskId === hold.id);
    strictEqual(approval?.organizationId, hold.org);
    strictEqual(approval.status, "pending");
    strictEqual(approval.decidedAt, null);
  }
  const isolation = await verifyIsolation(fixture, false);
  await checkNoSpend(db, principals);
  const passes = await automaticPasses(connections, 3);
  const executions = await verifyTasks(db, fixture);
  deepStrictEqual(
    await approvals(),
    initial,
    "Every pending approval must remain unchanged"
  );
  deepStrictEqual(await verifyIsolation(fixture, true), isolation);

  const [ledger] = await db`select count(*)::int as count from "CreditLedger"`;
  strictEqual(
    ledger.count,
    0,
    "The scheduler must not create any ledger entries"
  );
  const noSpend = await checkNoSpend(db, principals);
  const { passes: restart, evidence: debit } = await verifyDebit(
    db,
    principals,
    connections
  );
  const runs = await verifyRuns(
    db,
    [...passes, ...restart],
    fixture,
    debit.task_id,
    [...executions, debit.recovered_attempt]
  );
  deepStrictEqual(
    await approvals(),
    initial,
    "Restart must preserve all approvals"
  );
  deepStrictEqual(await verifyIsolation(fixture, true), isolation);
  deepStrictEqual(await verifyTasks(db, fixture, debit.task_id), executions);
  deepStrictEqual(await checkNoSpend(db, principals), noSpend);

  const report = {
    scope: "disposable_pg17_ci",
    product_commit: head,
    workflow_run_id: process.env.GITHUB_RUN_ID,
    workflow_run_attempt: process.env.GITHUB_RUN_ATTEMPT,
    disposable_service_identity_verified: true,
    synthetic_workspace_ids: principals.map((p) => p.org),
    tenant_isolation: isolation.distinct,
    same_account_workspace_switching: isolation.switches,
    tenant_policy: "0062_policy_subject_membership",
    tenant_scope: "synthetic_runtime_role",
    approval_holds: initial.map((a) => ({
      approval_id: a.id,
      task_id: a.taskId,
      workspace_id: a.organizationId,
      tool: holds.find((h) => h.id === a.taskId).tool,
      status: a.status,
      created_at: a.createdAt,
      decided_at: a.decidedAt,
    })),
    completed_task_ids: principals.map((p) => p.task),
    executions,
    runs,
    ledger_count: ledger.count,
    no_spend: {
      scope: "synthetic_scheduler",
      paid_generation_enabled: false,
      node_fetch: "blocked",
      node_tcp: "loopback_pg_only",
      ...noSpend,
    },
    separate_synthetic_debit: debit,
  };
  console.log("SCHEDULER_ACCEPTANCE_EVIDENCE", JSON.stringify(report));
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    "## Disposable PG17 scheduler and separate synthetic credit test\n\n```json\n" +
      JSON.stringify(report, null, 2) +
      "\n```\n"
  );
} finally {
  await tenantClient.closeTenantClient();
  await db.end({ timeout: 3 });
}
