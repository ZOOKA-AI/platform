import { and, asc, count, eq, notExists, sql } from "drizzle-orm";

import { isEmergencyStopped } from "@/lib/agents/emergency";
import type * as queriesModule from "@/lib/db/queries";
import { agentApproval, agentTask } from "@/lib/db/schema";
import { commanderActiveDb } from "@/lib/db/tenant-context";

/**
 * One workspace's runnable queue, read inside that workspace's own tenant scope.
 *
 * The scheduler's cross-tenant credential may read only the queue columns of AgentTask
 * (docs/release/eu-preview-20261207/eu-preview-roles.sql), so it cannot see approvals or the
 * emergency switch. It used to pick the oldest pending tasks blind: a task waiting for an owner's
 * approval was picked, skipped, and picked again on every pass, and the work queued behind it in
 * the same workspace never ran (production, 13 Dec 2026: the same candidate skipped six days
 * running while 18 tasks waited). Here the workspace answers for itself which of its tasks can run.
 *
 * Nothing is decided here that the worker does not check again: claimTask still revalidates the
 * approval for the exact payload and actor, and runTask still refuses an emergency-stopped workspace.
 */

export type RunnableCandidate = {
  id: string;
  organizationId: string;
  createdAt: Date;
  payload: Record<string, unknown> | null;
  title: string | null;
  instruction: string | null;
  ownerAgentId: string | null;
};

export type WorkspaceQueue = {
  organizationId: string;
  stopped: boolean;
  /** Oldest first, at most `limit`. */
  runnable: RunnableCandidate[];
  /** Pending tasks held by an approval that nobody has decided yet. */
  waitingApproval: number;
};

function tenantDb(): typeof queriesModule.db {
  const scoped = commanderActiveDb() as typeof queriesModule.db | null;
  if (!scoped) {
    // Outside a commander scope this would run on the shared connection, which under tenant RLS
    // sees nothing (and without RLS sees every tenant). Refuse instead of guessing.
    throw new Error("workspace_queue_requires_commander_scope");
  }
  return scoped;
}

const awaitingDecision = (db: typeof queriesModule.db) =>
  db
    .select({ one: sql`1` })
    .from(agentApproval)
    .where(
      and(
        eq(agentApproval.taskId, agentTask.id),
        eq(agentApproval.organizationId, agentTask.organizationId),
        eq(agentApproval.status, "pending")
      )
    );

export async function workspaceQueue(
  organizationId: string,
  limit: number
): Promise<WorkspaceQueue> {
  const db = tenantDb();
  if (await isEmergencyStopped(organizationId)) {
    return { organizationId, stopped: true, runnable: [], waitingApproval: 0 };
  }
  const runnable =
    limit > 0
      ? await db
          .select({
            id: agentTask.id,
            organizationId: agentTask.organizationId,
            createdAt: agentTask.createdAt,
            payload: agentTask.payload,
            title: agentTask.title,
            instruction: agentTask.instruction,
            ownerAgentId: agentTask.ownerAgentId,
          })
          .from(agentTask)
          .where(
            and(
              eq(agentTask.organizationId, organizationId),
              eq(agentTask.status, "pending"),
              notExists(awaitingDecision(db))
            )
          )
          .orderBy(asc(agentTask.createdAt))
          .limit(limit)
      : [];
  const [waiting] = await db
    .select({ n: count() })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        eq(agentTask.status, "pending"),
        sql`exists (${awaitingDecision(db)})`
      )
    );
  return {
    organizationId,
    stopped: false,
    runnable: runnable as RunnableCandidate[],
    waitingApproval: Number(waiting?.n ?? 0),
  };
}
