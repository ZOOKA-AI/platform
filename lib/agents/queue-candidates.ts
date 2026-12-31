import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  not,
  or,
  sql,
} from "drizzle-orm";

import { isEmergencyStopped } from "@/lib/agents/emergency";
import { WORKSPACE_ONLY_TASKS } from "@/lib/agents/task-visibility";
import type { db as sharedDb } from "@/lib/db/queries";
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

export interface RunnableCandidate {
  id: string;
  organizationId: string;
  createdAt: Date;
  queueTime: string;
  payload: Record<string, unknown> | null;
  title: string | null;
  instruction: string | null;
  ownerAgentId: string | null;
  actorUserId: string | null;
}

export interface WorkspaceQueue {
  organizationId: string;
  stopped: boolean;
  /** Oldest first, at most `limit`. */
  runnable: RunnableCandidate[];
  /** Pending tasks held by an approval that nobody has decided yet. */
  waitingApproval: number;
}

function tenantDb(): typeof sharedDb {
  const scoped = commanderActiveDb() as typeof sharedDb | null;
  if (!scoped) {
    // Outside a database scope this would run on the shared connection, which under tenant RLS
    // sees nothing (and without RLS sees every tenant). Refuse instead of guessing. The flag-off
    // scheduler path opens its own scoped phase (#583).
    throw new Error("workspace_queue_requires_commander_scope");
  }
  return scoped;
}

/**
 * True when the task's latest approval request is still undecided.
 *
 * Only the latest request counts, as in the worker (approvalState and requestTaskApproval read the
 * newest row): a changed payload adds a new request without closing the earlier one, so an old
 * pending row must not hide a newer approval or rejection.
 */
const latestApprovalPending = sql<boolean>`coalesce((
  select ${agentApproval.status} from ${agentApproval}
  where ${agentApproval.taskId} = ${agentTask.id}
    and ${agentApproval.organizationId} = ${agentTask.organizationId}
  order by ${agentApproval.createdAt} desc, ${agentApproval.id} desc
  limit 1
) = 'pending', false)`;

export async function workspaceQueue(
  organizationId: string,
  limit: number,
  viewerUserId?: string | null,
  includeWorkspaceOnly = true
): Promise<WorkspaceQueue> {
  const db = tenantDb();
  if (await isEmergencyStopped(organizationId)) {
    return { organizationId, stopped: true, runnable: [], waitingApproval: 0 };
  }
  const viewer =
    viewerUserId === undefined
      ? undefined
      : viewerUserId === null
        ? isNull(agentTask.actorUserId)
        : or(
            eq(agentTask.actorUserId, viewerUserId),
            includeWorkspaceOnly ? isNull(agentTask.actorUserId) : undefined
          );
  const runnable =
    limit > 0
      ? await db
          .select({
            id: agentTask.id,
            organizationId: agentTask.organizationId,
            createdAt: agentTask.createdAt,
            queueTime: sql<string>`to_char(${agentTask.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
            payload: agentTask.payload,
            title: agentTask.title,
            instruction: agentTask.instruction,
            ownerAgentId: agentTask.ownerAgentId,
            actorUserId: agentTask.actorUserId,
          })
          .from(agentTask)
          .where(
            and(
              eq(agentTask.organizationId, organizationId),
              eq(agentTask.status, "pending"),
              not(latestApprovalPending),
              or(
                isNotNull(agentTask.actorUserId),
                inArray(
                  sql<string>`${agentTask.payload}->>'tool'`,
                  WORKSPACE_ONLY_TASKS
                )
              ),
              viewer
            )
          )
          .orderBy(asc(agentTask.createdAt), asc(agentTask.id))
          .limit(limit)
      : [];
  const [waiting] = await db
    .select({ n: count() })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        eq(agentTask.status, "pending"),
        latestApprovalPending,
        viewer
      )
    );
  return {
    organizationId,
    stopped: false,
    runnable: runnable as RunnableCandidate[],
    waitingApproval: Number(waiting?.n ?? 0),
  };
}
