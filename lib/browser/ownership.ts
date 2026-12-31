import "server-only";

import { and, eq, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { agentTask, browserSession, organizationMember } from "@/lib/db/schema";
import { isUuid } from "@/lib/db/tenant";

/** Applied even when tenant RLS is off or an operational connection owns the table. */
export function browserOwnerPredicate(
  organizationId: string,
  ownerId: string
): SQL {
  if (!isUuid(organizationId) || !isUuid(ownerId)) {
    return sql`false`;
  }
  return (
    and(
      eq(browserSession.organizationId, organizationId),
      eq(browserSession.ownerId, ownerId),
      sql`exists (select 1 from ${organizationMember}
      where ${organizationMember.organizationId}::text = ${organizationId}
        and ${organizationMember.userId}::text = ${ownerId})`,
      sql`(${browserSession.taskId} is null or exists (select 1 from ${agentTask}
      where ${agentTask.id} = ${browserSession.taskId}
        and ${agentTask.organizationId} = ${organizationId}
        and ${agentTask.actorUserId}::text = ${ownerId}))`
    ) ?? sql`false`
  );
}

export function ownedBrowserSessionReference(
  sessionId: SQLWrapper,
  organizationId: string,
  ownerId: string
): SQL {
  return sql`exists (select 1 from ${browserSession}
    where ${browserSession.id} = ${sessionId}
      and ${browserOwnerPredicate(organizationId, ownerId)})`;
}
