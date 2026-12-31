import "server-only";

import {
  and,
  eq,
  ne,
  notLike,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { taskViewerPredicate } from "@/lib/agents/task-visibility";
import { isUserId } from "@/lib/auth/platform-role-policy";
import { agentApproval, agentTask, platformAuditLog } from "@/lib/db/schema";

/** Current authenticated membership, never a platform-role grant or request field. */
export interface AdminPersonalViewer {
  readonly organizationId: string;
  readonly userId: string;
}

export function adminPersonalViewer(
  organizationId: unknown,
  userId: unknown
): AdminPersonalViewer | null {
  return isUserId(organizationId) && isUserId(userId)
    ? Object.freeze({ organizationId, userId })
    : null;
}

/** Missing identities see only the explicit actorless operational allowlist. */
export function adminTaskVisibility(
  organizationId: string,
  viewerUserId?: string | null
): SQL {
  return (
    and(
      eq(agentTask.organizationId, organizationId),
      taskViewerPredicate(isUserId(viewerUserId) ? viewerUserId : null)
    ) ?? sql`false`
  );
}

/** Taskless/legacy evidence has no personal or operational ownership proof. */
export function adminTaskRecordVisibility(
  taskId: SQLWrapper,
  organizationId: string,
  viewerUserId?: string | null
): SQL {
  return sql`exists (
    select 1 from ${agentTask}
    where ${agentTask.id} = ${taskId}
      and ${adminTaskVisibility(organizationId, viewerUserId)}
  )`;
}

/** Decision reasons can be private even when copied into a platform audit row. */
export function adminApprovalAuditVisibility(
  viewer: AdminPersonalViewer | null
): SQL {
  const actor = adminPersonalViewer(viewer?.organizationId, viewer?.userId);
  const operational = and(
    ne(platformAuditLog.action, "approval"),
    notLike(platformAuditLog.action, "approval.%")
  );
  return (
    or(
      operational,
      actor
        ? sql`exists (
          select 1 from ${agentApproval}
          where ${agentApproval.id}::text = ${platformAuditLog.target}
            and ${agentApproval.organizationId} = ${actor.organizationId}
            and ${platformAuditLog.metadata}->>'organizationId' = ${actor.organizationId}
            and ${adminTaskRecordVisibility(agentApproval.taskId, actor.organizationId, actor.userId)}
        )`
        : sql`false`
    ) ?? sql`false`
  );
}
