import { timingSafeEqual } from "node:crypto";
import { runOwnedTask } from "@/lib/agents/run-owned-task";

import { runScheduler, schedulerConfig } from "@/lib/agents/scheduler";
import {
  passCounts,
  projectRuns,
  type SchedulerPhase,
  type SchedulerRunLog,
  safeId,
} from "@/lib/agents/scheduler-log";
import { PlatformUnavailable } from "@/lib/db/platform-client";
import {
  type EnqueueOutcome,
  enqueueDailyEvolution,
  evolutionWorkspaces,
  findPreviousPendingEvolution,
} from "@/lib/evolution/daily-trigger";
import { checkStaleApprovals, checkStuckTasks } from "@/lib/ops/owner-alerts";

export const maxDuration = 300;

/** Constant-time compare, so a wrong token cannot be discovered byte by byte. */
function matches(candidate: string, expected: string) {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

function authorize(request: Request) {
  const scheduler = process.env.SCHEDULER_TOKEN;
  const cron = process.env.CRON_SECRET;
  // No secret configured means the endpoint is closed, never open.
  if (!scheduler && !cron) {
    return false;
  }
  const direct = request.headers.get("x-scheduler-token") ?? "";
  const bearer = (request.headers.get("authorization") ?? "").replace(
    /^Bearer\s+/i,
    ""
  );
  // Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`; n8n and humans use SCHEDULER_TOKEN.
  return Boolean(
    (scheduler && (matches(direct, scheduler) || matches(bearer, scheduler))) ||
      (cron && matches(bearer, cron))
  );
}

/**
 * One bounded scheduling pass. Called by a cron, a queue trigger, or a human
 * with the scheduler token. The work is capped by three numbers from the
 * environment (per organisation, global, batch) so an invocation always finishes.
 */
function logRun(entry: SchedulerRunLog) {
  console.info(JSON.stringify(entry));
}

async function POSTHandler(request: Request) {
  if (!authorize(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  let phase: SchedulerPhase = "configuration";
  try {
    const now = new Date();
    const workspaces = evolutionWorkspaces();
    phase = "enqueue_evolution";
    const evolution = await enqueueDailyEvolution(workspaces, now);
    phase = "dispatch_evolution";
    const evolutionRuns = await dispatchEvolution(evolution);
    // Today's cycle goes first. Recover a bounded number of already-queued jobs from yesterday.
    phase = "recover_evolution";
    const evolutionRecovery = await findPreviousPendingEvolution(
      workspaces,
      now,
      schedulerConfig().batchSize
    );
    phase = "dispatch_recovery";
    evolutionRuns.push(...(await dispatchEvolution(evolutionRecovery)));
    // Tasks nobody claimed for ten minutes alert the owner; a failed count never stops the pass.
    phase = "check_stuck";
    let stuckCheck: "ok" | "failed" = "ok";
    await Promise.resolve()
      .then(() => checkStuckTasks(now, 0))
      .catch(() => {
        stuckCheck = "failed";
      });
    // Approval-age monitoring is an observation, never a decision or a gate
    // that can stop unrelated work. A failed/missing reporting connection is
    // explicit, not a zero count.
    const approvalCheck = await checkStaleApprovals(now, 0);
    let result: unknown;
    try {
      phase = "queue_pass";
      result = await runScheduler();
    } catch (error) {
      // With no tenant-scoped work done, keep the explicit 503 below rather than a quiet 200.
      if (
        !(error instanceof PlatformUnavailable) ||
        evolutionRuns.length === 0
      ) {
        throw error;
      }
      // The cross-tenant pass is unavailable here (for example on production); the tenant-scoped
      // evolution runs above still happened.
      result = { ran: false, reason: error.message };
    }
    logRun({
      msg: "scheduler.run",
      outcome: "ok",
      evolution: evolution.map(({ organizationId, status, taskId }) => ({
        organizationId: safeId(organizationId),
        status,
        taskId: safeId(taskId),
      })),
      recovered: evolutionRecovery.length,
      runs: projectRuns(evolutionRuns),
      platformPass: (result as { ran?: boolean } | null)?.ran !== false,
      stuckCheck,
      approvalCheck,
      pass: passCounts(result),
    });
    return Response.json(
      {
        result,
        evolution,
        evolutionRecovery,
        evolutionRuns,
        ...(approvalCheck.status === "incomplete" && { approvalCheck }),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A fixed code only: the exception text stays out of the log.
    logRun({
      msg: "scheduler.run",
      outcome: "error",
      phase,
      error:
        message === "platform_connection_required"
          ? "platform_connection_required"
          : error instanceof PlatformUnavailable
            ? "platform_unavailable"
            : "scheduler_failed",
    });
    if (message === "platform_connection_required") {
      return Response.json(
        {
          error: "platform_connection_required",
          detail: "DATABASE_URL_PLATFORM is not configured.",
        },
        { status: 503 }
      );
    }
    if (error instanceof PlatformUnavailable) {
      // Closed by design (for example the platform connection must not point at production).
      return Response.json({ error: message }, { status: 503 });
    }
    return Response.json({ error: "scheduler_failed" }, { status: 500 });
  }
}

/** Run the known tasks in their own workspace even when the platform pass is unavailable. */
async function dispatchEvolution(outcomes: EnqueueOutcome[]) {
  const runs: unknown[] = [];
  for (const { organizationId, status, taskId } of outcomes) {
    if (!taskId || (status !== "queued" && status !== "pending_recovery")) {
      continue;
    }
    runs.push(
      await runOwnedTask(organizationId, taskId).catch(() => ({
        ok: false,
        taskId,
        status: "failed",
        // A fixed code: the thrown message can carry database or provider details.
        error: "run_failed",
      }))
    );
  }
  return runs;
}

export const POST = POSTHandler;
export const GET = POSTHandler;
