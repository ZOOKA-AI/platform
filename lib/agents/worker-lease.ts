import { and, eq, gt, lt, sql } from "drizzle-orm";

import { commanderDb as db } from "@/lib/agents/command-center";
import { agentExecution, agentTask } from "@/lib/db/schema";

/**
 * How long an attempt may hold a task without proving it is alive.
 *
 * A worker on a serverless platform can be frozen mid-request. Without a lease,
 * that task stays "in progress" for ever and the queue silently stops for that
 * workspace. The sweep below is the only thing that repairs it.
 */
export const LEASE_MS = 90_000;
export const HEARTBEAT_MS = 30_000;

export function leaseDeadline(from: Date = new Date()) {
  return new Date(from.getTime() + LEASE_MS);
}

/** Refreshes the heartbeat, and refuses to extend an attempt that is already gone. */
export async function heartbeat(executionId: string, organizationId: string) {
  return db.transaction(async (tx) => {
    // Acquire the row before testing its deadline. An UPDATE can evaluate its
    // WHERE clause before waiting on another transaction's row lock.
    const [locked] = await tx
      .select({ id: agentExecution.id })
      .from(agentExecution)
      .where(
        and(
          eq(agentExecution.id, executionId),
          eq(agentExecution.organizationId, organizationId),
          eq(agentExecution.status, "running")
        )
      )
      .for("update")
      .limit(1);
    if (!locked) {
      return null;
    }
    const [row] = await tx
      .update(agentExecution)
      .set({
        heartbeatAt: sql`clock_timestamp()`,
        leaseExpiresAt: sql`clock_timestamp() + ${LEASE_MS} * interval '1 millisecond'`,
      })
      .where(
        and(
          eq(agentExecution.id, executionId),
          eq(agentExecution.organizationId, organizationId),
          eq(agentExecution.status, "running"),
          gt(agentExecution.leaseExpiresAt, sql`clock_timestamp()`)
        )
      )
      .returning({ id: agentExecution.id });
    return row ?? null;
  });
}

/**
 * Finds attempts whose lease ran out and closes them, inside each workspace's own
 * transaction. Returns the tasks it repaired.
 *
 * The task is never set to `completed`: nothing verified the work. When the attempt's tool is
 * safe to repeat (read-only), the task goes back to `pending`, so a worker picks it up again and
 * the run's retry ceiling still applies (a task that keeps killing workers ends `blocked`). The
 * scheduler only dispatches pending tasks, so `failed` here used to end the task for good after
 * any worker crash. A tool that writes something stays `failed`: repeating it could do the work
 * twice, so a person decides.
 */
export async function reclaimExpiredLeases(
  runInTenant: <T>(
    organizationId: string,
    fn: () => Promise<T>,
    userId?: string | null
  ) => Promise<T>,
  expired: Array<{
    executionId: string;
    taskId: string;
    organizationId: string;
    tool?: string;
    actorUserId?: string | null;
  }>,
  retrySafe: (tool: string) => boolean = () => false
) {
  const repaired: string[] = [];
  for (const row of expired) {
    await runInTenant(
      row.organizationId,
      async () => {
        const [closed] = await db
          .update(agentExecution)
          .set({
            status: "timed_out",
            finishedAt: new Date(),
            error: "lease_expired",
            leaseExpiresAt: null,
          })
          .where(
            and(
              eq(agentExecution.id, row.executionId),
              eq(agentExecution.organizationId, row.organizationId),
              eq(agentExecution.status, "running"),
              lt(agentExecution.leaseExpiresAt, sql`clock_timestamp()`)
            )
          )
          .returning({ id: agentExecution.id });
        if (!closed) {
          return;
        }
        const requeue = row.tool !== undefined && retrySafe(row.tool);
        const at = new Date().toISOString();
        await db
          .update(agentTask)
          .set(
            requeue
              ? {
                  status: "pending",
                  ownerAgentId: null,
                  claimedAt: null,
                  evidence: sql`${`Lease expired: the worker never reported back. Requeued by recovery at ${at} (read-only tool, safe to repeat).`}`,
                }
              : {
                  status: "failed",
                  evidence: sql`${`Lease expired: the worker never reported back. Closed by recovery at ${at}.`}`,
                  reportedAt: new Date(),
                }
          )
          .where(
            and(
              eq(agentTask.id, row.taskId),
              eq(agentTask.organizationId, row.organizationId),
              eq(agentTask.status, "in_progress")
            )
          );
        repaired.push(row.taskId);
      },
      row.actorUserId ?? null
    );
  }
  return repaired;
}

export function idempotencyKey(taskId: string, tool: string, attempt: number) {
  return `${taskId}:${tool}:${attempt}`;
}
