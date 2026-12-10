import "server-only";

import { and, eq, sql } from "drizzle-orm";
import {
  db,
  reserveWorkspaceUsage,
  settleWorkspaceUsageReservation,
} from "@/lib/db/queries";
import { agentTask, usageEvent } from "@/lib/db/schema";
import { isUuid } from "@/lib/db/tenant";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

type AdmissionDb = Pick<typeof db, "select" | "execute">;

/** Always lock usage before task rows, including when no proof exists yet. */
export async function withTaskUsageLock<T>(
  organizationId: string,
  work: () => Promise<T>
): Promise<T> {
  const active = commanderActiveDb() as typeof db | null;
  const database = active ?? db;
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`usage:${organizationId}:agent_run`}))`
    );
    return runWithCommanderDb(tx, work);
  });
}

/** The same lock is used by transfer, worker reuse and Chat settlement. */
export async function validTaskUsageReservation(
  tx: AdmissionDb,
  input: { organizationId: string; userId: string; reservationId: string }
): Promise<boolean> {
  if (!isUuid(input.reservationId) || !isUuid(input.userId)) {
    return false;
  }
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`usage:${input.organizationId}:agent_run`}))`
  );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`task-usage-proof:${input.reservationId}`}, 0))`
  );
  const [proof] = await tx
    .select({ id: usageEvent.id })
    .from(usageEvent)
    .where(
      and(
        eq(usageEvent.id, input.reservationId),
        eq(usageEvent.organizationId, input.organizationId),
        eq(usageEvent.userId, input.userId),
        eq(usageEvent.event, "agent_run"),
        eq(usageEvent.quantity, 1)
      )
    )
    .limit(1);
  return Boolean(proof);
}

/**
 * Called inside the runner's claim/start transaction after a fresh entitlement
 * check outside the transaction. A locked task owns exactly one usage event;
 * recovered/retried attempts reuse it instead of charging a second run.
 */
export async function reserveTaskAgentUsage(input: {
  organizationId: string;
  userId: string;
  taskId: string;
  agentId: string;
  limit: number;
}): Promise<
  | { ok: true; reservationId: string; reused: boolean }
  | { ok: false; error: string }
> {
  if (!commanderActiveDb()) {
    throw new Error("task_admission_requires_transaction");
  }
  const [task] = await db
    .select({
      actorUserId: agentTask.actorUserId,
      reservationId: agentTask.agentUsageReservationId,
    })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        eq(agentTask.ownerAgentId, input.agentId),
        eq(agentTask.status, "in_progress")
      )
    )
    .for("update")
    .limit(1);
  if (!task || task.actorUserId !== input.userId) {
    return { ok: false, error: "task_actor_not_authorized" };
  }
  if (task.reservationId) {
    return (await validTaskUsageReservation(db, {
      ...input,
      reservationId: task.reservationId,
    }))
      ? { ok: true, reservationId: task.reservationId, reused: true }
      : { ok: false, error: "task_admission_invalid" };
  }
  const reservation = await reserveWorkspaceUsage({
    organizationId: input.organizationId,
    userId: input.userId,
    event: "agent_run",
    limit: input.limit,
  });
  if (!reservation.allowed) {
    return { ok: false, error: "agent_run_quota_exceeded" };
  }
  await db
    .update(agentTask)
    .set({ agentUsageReservationId: reservation.reservationId })
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        eq(agentTask.actorUserId, input.userId)
      )
    );
  return { ok: true, reservationId: reservation.reservationId, reused: false };
}

/** A cancelled unstarted transfer may be released only after Chat asked to void it. */
export async function releaseUnusedTaskAgentUsage(task: {
  organizationId: string;
  agentUsageReservationId?: string | null;
  agentUsageReleaseRequested?: boolean;
}) {
  if (task.agentUsageReservationId && task.agentUsageReleaseRequested) {
    await settleWorkspaceUsageReservation({
      organizationId: task.organizationId,
      reservationId: task.agentUsageReservationId,
      outcome: "void",
    });
  }
}
