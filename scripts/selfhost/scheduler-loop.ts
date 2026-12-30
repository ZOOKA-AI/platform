/**
 * The scheduler process.
 *
 * One leader at a time: `runScheduler` takes a PostgreSQL advisory lock, so running three
 * of these is safe and only one dispatches per tick. Lease repair happens first inside
 * that function, which is why a crashed worker does not wedge its workspace.
 *
 * A plain process: no HTTP trigger, no platform cron, no paid scheduler service.
 */

import { schedulerConfig } from "../../lib/platform/config";

const config = schedulerConfig();
const log = (event: string, detail: Record<string, unknown> = {}) =>
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      service: "scheduler",
      event,
      ...detail,
    })
  );

let stopping = false;
process.on("SIGTERM", () => {
  stopping = true;
  log("shutdown_requested");
});
process.on("SIGINT", () => {
  stopping = true;
});

async function main() {
  log("scheduler_started", {
    intervalMs: config.scheduler.intervalMs,
    batchSize: config.scheduler.batchSize,
  });

  while (!stopping) {
    const started = Date.now();
    try {
      const { runScheduler } = await import("../../lib/agents/scheduler");
      const result = await runScheduler({
        batchSize: config.scheduler.batchSize,
        globalLimit: config.scheduler.globalLimit,
        // The core calls this perOrganizationLimit; "workspace" is the product's word
        // for the same thing, and the operator sets it to their capacity.
        perOrganizationLimit: config.scheduler.perWorkspaceLimit,
        tool: process.env.SCHEDULER_TOOL || undefined,
      });
      const { checkStaleApprovals } = await import(
        "../../lib/ops/owner-alerts"
      );
      const approvalCheck = await checkStaleApprovals();
      // Logged as one line per pass so `docker compose logs` doubles as an audit trail.
      log("pass", {
        run_id: result.schedulerRunId ?? null,
        ran: result.ran,
        reason: result.reason,
        reclaimed: result.reclaimed,
        attempted: result.attempted,
        succeeded: result.succeeded,
        failed: result.failed,
        approval_check: approvalCheck,
      });
    } catch {
      // Raw exceptions can contain tenant information or credentials. The
      // persisted SchedulerRun uses a fixed error category for investigation.
      log("pass_failed", { error: "scheduler_pass_failed" });
    }
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.max(500, config.scheduler.intervalMs - (Date.now() - started))
      )
    );
  }
  log("scheduler_stopped");
}

async function runRealtimeDeadlines() {
  const apiKey = process.env.OPENAI_REALTIME_API_KEY;
  const budgetUrl = process.env.DATABASE_URL_INTERNAL_BUDGET;
  if (!apiKey || !budgetUrl) {
    return;
  }

  const { internalBudgetConnection } = await import(
    "../../lib/db/internal-budget-client"
  );
  const { closeDueRealtimeCall, drainDueRealtimeCalls } = await import(
    "../../lib/live/realtime-deadline-worker"
  );
  const { holdStopWorkerLease } = await import(
    "../../lib/live/realtime-stop-worker"
  );
  // The lease is what lets the live route see this worker; it needs a session connection.
  const leaseUrl = process.env.DATABASE_URL_REALTIME_STOP_WORKER || budgetUrl;
  let lease: Awaited<ReturnType<typeof holdStopWorkerLease>> = null;
  const intervalMs = 1000;
  while (!stopping) {
    const started = Date.now();
    try {
      lease ??= await holdStopWorkerLease(leaseUrl);
      await lease?.beat();
    } catch {
      await lease?.release().catch(() => undefined);
      lease = null;
      log("realtime_stop_lease_failed");
    }
    try {
      const sql = await internalBudgetConnection();
      const closed = await drainDueRealtimeCalls(() =>
        stopping ? Promise.resolve(false) : closeDueRealtimeCall(sql, apiKey)
      );
      if (closed) {
        log("realtime_deadlines_closed", { closed });
      }
    } catch {
      // Keep the call due until a future tick can confirm closure.
      log("realtime_deadline_pass_failed");
    }
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(250, intervalMs - (Date.now() - started)))
    );
  }
  await lease?.release().catch(() => undefined);
}

Promise.all([main(), runRealtimeDeadlines()]);
