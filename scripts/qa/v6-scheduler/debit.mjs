import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { randomUUID } from "node:crypto";
import credits from "../../../lib/saas/credits.ts";
import { automaticPasses } from "./cycles.mjs";
import { url } from "./fixture.mjs";

// The free scheduler tasks must NEVER create ledger rows. Only after the loop
// has stopped, fund an independent disposable workspace for a real ledger race.
export async function verifyDebit(db, principals, connections) {
  const organizationId = randomUUID();
  await db`insert into "Organization" (id,name) values (${organizationId},'Synthetic ledger probe')`;
  // Use the application's multi-connection test pool for concurrent retries.
  const { useCreditsDatabase: configureCreditsDatabase } = credits;
  configureCreditsDatabase(`${url}?idle_timeout=1`);
  const grant = {
    organizationId,
    key: `qa-grant:${randomUUID()}`,
    credits: 100,
  };
  deepStrictEqual(await credits.grantCredits(grant), {
    ok: true,
    duplicate: false,
    credits: 100,
    balance: 100,
  });
  deepStrictEqual(await credits.grantCredits(grant), {
    ok: true,
    duplicate: true,
    credits: 0,
    balance: 100,
  });

  // Model a lost response after the debit committed. The abandoned attempt
  // is fixture data only. Recovery must close it once without running the tool.
  const taskId = randomUUID();
  const executionId = randomUUID();
  await db`insert into "AgentTask" (id,"organizationId",title,instruction,status,payload)
    values (${taskId},${organizationId},'Expired synthetic attempt','Never dispatch','in_progress',
      '{"tool":"studio_ai_generate"}')`;
  await db`insert into "AgentExecution" (id,"taskId","organizationId",tool,attempt,status,"leaseExpiresAt","startedAt")
    values (${executionId},${taskId},${organizationId},'studio_ai_generate',1,'running',
      now()-interval '5 minutes',now()-interval '6 minutes')`;
  const debit = {
    organizationId,
    key: `spend:${executionId}`,
    credits: 30,
    reference: taskId,
  };
  const results = await Promise.all(
    Array.from({ length: 4 }, () => credits.spendCredits(debit))
  );
  const first = results.filter((r) => !r.duplicate);
  deepStrictEqual(first, [
    { ok: true, duplicate: false, credits: 30, balance: 70 },
  ]);
  const duplicate = { ok: true, duplicate: true, credits: 0, balance: 70 };
  const retries = results.filter((r) => r.duplicate);
  deepStrictEqual(retries, [duplicate, duplicate, duplicate]);
  const passes = await automaticPasses(connections, 2);
  const attempts =
    await db`select e.id, e."taskId", e.attempt, e.status, e.error, e."leaseExpiresAt",
      e."finishedAt", t."reportedAt", t.status as task_status
    from "AgentExecution" e join "AgentTask" t on t.id = e."taskId"
    where t.id = ${taskId} and t."organizationId" = ${organizationId} and e."organizationId" = ${organizationId}`;
  strictEqual(attempts.length, 1);
  const { finishedAt, reportedAt, ...attempt } = attempts[0];
  deepStrictEqual(attempt, {
    id: executionId,
    taskId,
    attempt: 1,
    status: "timed_out",
    error: "lease_expired",
    leaseExpiresAt: null,
    task_status: "failed",
  });
  const [total] = await db`select count(*)::int as count from "AgentExecution"`;
  strictEqual(total.count, principals.length + 1);
  const replay = await credits.spendCredits(debit);
  deepStrictEqual(replay, duplicate);
  deepStrictEqual(await credits.spendCredits({ ...debit, credits: 31 }), {
    ok: false,
    reason: "key_conflict",
    balance: 70,
  });
  deepStrictEqual(
    await credits.spendCredits({ ...debit, key: randomUUID(), credits: 71 }),
    { ok: false, reason: "insufficient", balance: 70 }
  );
  for (const { org } of principals) {
    deepStrictEqual(
      await credits.spendCredits({ ...debit, organizationId: org }),
      { ok: false, reason: "key_conflict", balance: 0 }
    );
    strictEqual(await credits.creditBalance(org), 0);
  }
  const ledger =
    await db`select "organizationId", kind, credits::int, "idempotencyKey", reference
    from "CreditLedger" order by kind`;
  deepStrictEqual(
    [...ledger],
    [
      {
        organizationId,
        kind: "spend",
        credits: -30,
        idempotencyKey: debit.key,
        reference: taskId,
      },
      {
        organizationId,
        kind: "topup",
        credits: 100,
        idempotencyKey: grant.key,
        reference: null,
      },
    ]
  );
  const balance = await credits.creditBalance(organizationId);
  strictEqual(balance, 70);
  return {
    passes,
    evidence: {
      task_id: taskId,
      recovered_attempt: { ...attempt, finishedAt, reportedAt },
      synthetic_workspace_id: organizationId,
      key: debit.key,
      initial_credits: grant.credits,
      concurrent_attempts: results.length,
      concurrent_duplicates: retries.length,
      replay_credits: replay.credits,
      debit_rows: ledger.filter((r) => r.kind === "spend").length,
      debited_credits: first[0].credits,
      final_credits: balance,
      foreign_key_conflicts: principals.length,
      amount_conflict_rejected: true,
      overdraft_rejected: true,
    },
  };
}

export async function checkNoSpend(db, principals) {
  const [counts] = await db`
    select (select count(*)::int from "CreditLedger" where "organizationId" in ${db(principals.map((p) => p.org))}) as scheduler_ledger_rows,
      (select count(*)::int from "InternalExecutionBudget") as budget_reservations,
      (select coalesce(sum("actualMicros"),0)::int from "InternalExecutionBudget") as actual_usd_micros,
      (select count(*)::int from "StudioSpendApproval") as spend_approvals,
      (select count(*)::int from "MediaJob") as media_jobs,
      (select count(*)::int from "BrowserSession") as browser_sessions,
      (select count(*)::int from "UsageEvent") as usage_events,
      (select count(*)::int from token_wallets) as token_wallets,
      (select count(*)::int from creative_usage) as creative_usage,
      (select count(*)::int from approval_alert_delivery) as webhook_claims`;
  for (const [name, count] of Object.entries(counts)) {
    strictEqual(count, 0, `Unexpected synthetic activity: ${name}`);
  }
  return counts;
}
