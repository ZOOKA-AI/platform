import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

// Only the real long-running process may initiate a pass. Never pass the
// fixture admin connection, provider credentials or webhook destinations.
export async function automaticPasses(connections, count) {
  const { nodeArgs } = await import("./fixture.mjs");
  // PostgreSQL timestamp columns have no offset. postgres.js reads them in
  // local time, so require UTC on the runner as well as the disposable DB.
  const launchedAt = new Date();
  strictEqual(launchedAt.getTimezoneOffset(), 0, "Expected a UTC runner");
  const child = spawn(
    process.execPath,
    [...nodeArgs, "scripts/selfhost/scheduler-loop.ts"],
    {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        ...connections,
        PAID_GENERATION_ENABLED: "false",
        AUTH_SECRET: "synthetic-disposable-ci-only",
        SCHEDULER_INTERVAL_MS: "4000",
        SCHEDULER_BATCH_SIZE: "1",
        SCHEDULER_GLOBAL_LIMIT: "1",
        SCHEDULER_PER_WORKSPACE_LIMIT: "1",
        SCHEDULER_TOOL: "load_skill",
        ALERT_WEBHOOK_URL: "",
        EVOLUTION_ORG_IDS: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
      killSignal: "SIGKILL",
    }
  );
  const passes = [];
  let stopped = false;
  let failed = false;
  createInterface({ input: child.stderr }).on("line", (line) => {
    // Only expose fixed event categories, never raw exceptions.
    for (const event of [
      "scheduler_cursor_unavailable",
      "scheduler_dispatch_failed",
      "schedule_materialisation_failed",
      "agent_approval_age_check_failed",
      "agent_approval_age_check_unverified_scope",
      "Scheduler QA refused a non-fixture connection",
    ]) {
      if (line.includes(event)) {
        console.error(event);
        failed = true;
      }
    }
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    if (value?.service !== "scheduler") {
      return;
    }
    if (value.event === "scheduler_stopped") {
      stopped = true;
    }
    if (value.event === "pass_failed") {
      failed = true;
    }
    if (value.event === "pass") {
      passes.push({ ...value, launchedAt, observedAt: new Date() });
    }
    if (
      value.event === "pass_failed" ||
      (value.event === "pass" && passes.length === count)
    ) {
      child.kill("SIGTERM");
    }
  });
  const [code, signal] = await once(child, "close");
  strictEqual(code, 0, `Scheduler exited with ${code ?? signal}`);
  ok(stopped, "Expected clean scheduler shutdown");
  strictEqual(failed, false, "Automatic loop reported a failure");
  strictEqual(passes.length, count, "Missing or unexpected automatic passes");
  return passes;
}

function orderedDates(...dates) {
  return dates.every(
    (at, i) =>
      at instanceof Date &&
      Number.isFinite(at.getTime()) &&
      (i === 0 || dates[i - 1] <= at)
  );
}

export function verifyRunWindow(run, executions, { launchedAt, observedAt }) {
  const { started_at: start, finished_at: finish } = run;
  ok(
    orderedDates(launchedAt, start, finish, observedAt),
    "Persisted run must fall within the runner's observation window"
  );
  for (const taskId of run.executed_task_ids) {
    const execution = executions.find((e) => e.taskId === taskId);
    ok(execution, "Run must reference a verified execution");
    const { startedAt, claimedAt, reportedAt, finishedAt } = execution;
    ok(
      orderedDates(start, startedAt, claimedAt, reportedAt, finishedAt, finish),
      "Execution start, claim, report and finish must be ordered within their run"
    );
  }
  // An expired attempt predates the restart. The lease worker closes it
  // before reporting the failed task, in the opposite order to success.
  for (const taskId of run.repaired_task_ids) {
    const repair = executions.find((e) => e.taskId === taskId);
    ok(repair, "Run must reference a verified repair");
    ok(
      orderedDates(start, repair.finishedAt, repair.reportedAt, finish),
      "Repair finish and task report must be ordered within their restart run"
    );
  }
}

export async function verifyRuns(
  db,
  passes,
  { principals, holds },
  recoveryTaskId,
  executions
) {
  const records =
    await db`select id,"startedAt","finishedAt",status,"claimedCount","succeededCount",
    "failedCount","skippedCount","reclaimedCount",detail from "SchedulerRun" order by "startedAt",id`;
  strictEqual(records.length, passes.length);
  strictEqual(new Set(passes.map((p) => p.run_id)).size, passes.length);
  const restart = principals.length + 1;
  return passes.map((p, i) => {
    const r = records[i];
    const repaired = i === restart ? [recoveryTaskId] : [];
    const principal = principals[i];
    const expected = principal ? 1 : 0;
    match(p.run_id, /^[0-9a-f-]{36}$/i);
    strictEqual(r.id, p.run_id, "Logged UUID must match its persisted cycle");
    strictEqual(p.ran, true);
    strictEqual(p.attempted, expected);
    strictEqual(p.succeeded, expected);
    strictEqual(p.failed, 0);
    strictEqual(p.reclaimed, repaired.length);
    deepStrictEqual(
      p.approval_check,
      i === 0 || i === restart
        ? { status: "logged", count: 1 }
        : { status: "skipped", count: null }
    );
    strictEqual(r.status, "finished");
    if (i > 0) {
      ok(r.startedAt >= records[i - 1].finishedAt);
    }
    strictEqual(r.claimedCount, p.attempted);
    strictEqual(r.succeededCount, p.succeeded);
    strictEqual(r.failedCount, 0);
    strictEqual(r.skippedCount, 0);
    strictEqual(r.reclaimedCount, p.reclaimed);
    deepStrictEqual(r.detail.repaired, repaired);
    const { config, outcomes, queue, reason, materialiseError } = r.detail;
    strictEqual(materialiseError, null);
    strictEqual(config.organizationId, undefined);
    strictEqual(config.batchSize, 1);
    strictEqual(reason, p.reason);
    strictEqual(queue.runnable, expected);
    strictEqual(queue.stopped, 0);
    if (principal) {
      strictEqual(reason, undefined);
      deepStrictEqual(outcomes, [
        {
          taskId: principal.task,
          organizationId: principal.org,
          status: "completed",
          tool: "load_skill",
        },
      ]);
    } else {
      deepStrictEqual(outcomes, []);
      // Historical actorless external holds remain persisted but are hidden by
      // 0083. The scheduler counts only authorized workspace-visible holds.
      strictEqual(
        queue.waitingApproval,
        holds.filter((h) => !h.legacyActorless).length
      );
      strictEqual(reason, "no_runnable_work_held");
    }
    const item = {
      phase: i < restart ? "automatic" : "restart",
      repaired_task_ids: repaired,
      run_id: r.id,
      workflow_run_id: process.env.GITHUB_RUN_ID,
      cycle: i + 1,
      runner_launched_at: p.launchedAt,
      runner_observed_at: p.observedAt,
      started_at: r.startedAt,
      finished_at: r.finishedAt,
      status: r.status,
      claimed: r.claimedCount,
      succeeded: r.succeededCount,
      failed: r.failedCount,
      skipped: r.skippedCount,
      reclaimed: r.reclaimedCount,
      scope: "synthetic_global",
      approval_age_check: p.approval_check,
      executed_workspace_ids: outcomes.map((o) => o.organizationId),
      executed_task_ids: outcomes.map((o) => o.taskId),
      queue: {
        runnable: queue.runnable,
        waiting_approval: queue.waitingApproval,
        stopped: queue.stopped,
      },
      idle_reason: reason ?? null,
    };
    verifyRunWindow(item, executions, p);
    console.log("PERSISTED_SCHEDULER_RUN", JSON.stringify(item));
    return item;
  });
}

export async function verifyTasks(
  db,
  { principals, holds },
  recoveryTaskId = null
) {
  const tasks =
    await db`select id,"organizationId",status,evidence,"claimedAt","reportedAt","approvalRequired",payload from "AgentTask"
      where id is distinct from ${recoveryTaskId}::uuid`;
  strictEqual(tasks.length, principals.length + holds.length);
  const executions =
    await db`select "taskId","organizationId","agentId",tool,attempt,status,"idempotencyKey","startedAt","finishedAt" from "AgentExecution"
      where "taskId" is distinct from ${recoveryTaskId}::uuid order by "taskId"`;
  strictEqual(executions.length, principals.length);
  const evidence = principals.map((own, i) => {
    const task = tasks.find((t) => t.id === own.task);
    strictEqual(task?.organizationId, own.org);
    strictEqual(task.status, "completed");
    ok(task.evidence.includes(own.marker));
    ok(!task.evidence.includes(principals[1 - i].marker));
    const execution = executions.find((e) => e.taskId === own.task);
    ok(execution, "Completed task must have a persisted execution");
    const { startedAt, finishedAt, ...attempt } = execution;
    deepStrictEqual(attempt, {
      taskId: own.task,
      organizationId: own.org,
      agentId: own.agent,
      tool: "load_skill",
      attempt: 1,
      status: "succeeded",
      idempotencyKey: `${own.task}:load_skill:1`,
    });
    // startedAt defaults to the claim transaction's now(). Success retains
    // claimedAt and writes reportedAt before closing the execution.
    const { claimedAt, reportedAt } = task;
    ok(
      orderedDates(startedAt, claimedAt, reportedAt, finishedAt),
      "Expected valid execution start, claim, report and finish in order"
    );
    return { ...execution, claimedAt, reportedAt };
  });
  for (const { id, org, tool } of holds) {
    const task = tasks.find((t) => t.id === id);
    strictEqual(task?.organizationId, org);
    strictEqual(task.status, "pending");
    strictEqual(task.approvalRequired, true);
    strictEqual(task.claimedAt, null);
    strictEqual(task.reportedAt, null);
    strictEqual(task.evidence, null);
    strictEqual(task.payload.tool, tool);
  }
  return evidence;
}
