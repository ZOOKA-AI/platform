import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import { agentExecution, agentTask } from "@/lib/db/schema";
import type { Caller } from "./sessions";

// A scheduled browser worker owns its session by AgentIdentity.id. Only an
// authorized workspace manager may review that task's screenshot. A private
// chat has no task association and remains restricted to its human owner.
export async function mayReadBrowserEvidence(
  caller: Caller,
  session: { organizationId: string; ownerId: string; taskId: string | null }
) {
  if (session.organizationId !== caller.organizationId) {
    return false;
  }
  if (session.ownerId === caller.userId) {
    return true;
  }
  if (!session.taskId || !["owner", "admin"].includes(caller.role)) {
    return false;
  }
  const [task] = await db
    .select({ id: agentTask.id })
    .from(agentTask)
    .innerJoin(
      agentExecution,
      and(
        eq(agentExecution.taskId, agentTask.id),
        eq(agentExecution.organizationId, caller.organizationId),
        eq(agentExecution.agentId, session.ownerId),
        eq(agentExecution.tool, "browser_task_run")
      )
    )
    .where(
      and(
        eq(agentTask.organizationId, caller.organizationId),
        eq(agentTask.id, session.taskId)
      )
    )
    .limit(1);
  return Boolean(task);
}
