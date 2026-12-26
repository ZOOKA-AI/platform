import {
  and,
  desc,
  eq,
  exists,
  isNotNull,
  ne,
  notExists,
  sql,
} from "drizzle-orm";
import { db } from "@/lib/db/queries";
import {
  agentExecution,
  agentTask,
  browserEvent,
  browserSession,
} from "@/lib/db/schema";
import type { Caller } from "./sessions";

type Session = typeof browserSession.$inferSelect;
type SessionIdentity = Pick<
  Session,
  "id" | "organizationId" | "ownerId" | "taskId"
>;

// Apply the same task, agent and workspace checks before pagination and
// again for individual requests. Retries can produce multiple executions.
function workerTask(
  organizationId: string,
  session: SessionIdentity | typeof browserSession
) {
  return db
    .select({ id: agentTask.id })
    .from(agentTask)
    .innerJoin(
      agentExecution,
      and(
        eq(agentExecution.taskId, agentTask.id),
        eq(agentExecution.organizationId, organizationId),
        sql`${agentExecution.agentId}::text = ${session.ownerId}`,
        eq(agentExecution.tool, "browser_task_run")
      )
    )
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        sql`${agentTask.id} = ${session.taskId}`,
        notExists(
          db
            .select({ id: browserEvent.id })
            .from(browserEvent)
            .where(
              and(
                eq(browserEvent.organizationId, organizationId),
                eq(browserEvent.sessionId, session.id),
                eq(browserEvent.kind, "chat_bound")
              )
            )
        )
      )
    );
}

export async function mayManageWorkerSession(
  caller: Caller,
  session: SessionIdentity
) {
  if (
    session.organizationId !== caller.organizationId ||
    !session.taskId ||
    !["owner", "admin"].includes(caller.role)
  ) {
    return false;
  }
  const [task] = await workerTask(caller.organizationId, session).limit(1);
  return Boolean(task);
}

export async function mayReadBrowserEvidence(
  caller: Caller,
  session: SessionIdentity
) {
  return (
    session.organizationId === caller.organizationId &&
    (session.ownerId === caller.userId ||
      mayManageWorkerSession(caller, session))
  );
}

export function workerSessionView({
  id,
  taskId,
  status,
  createdAt,
}: Pick<Session, "id" | "taskId" | "status" | "createdAt">) {
  return { id, taskId, status, createdAt, workerManaged: true };
}

export async function listManagedWorkerSessions(caller: Caller) {
  if (!["owner", "admin"].includes(caller.role)) {
    return [];
  }
  const rows = await db
    .select({
      id: browserSession.id,
      taskId: browserSession.taskId,
      status: browserSession.status,
      createdAt: browserSession.createdAt,
    })
    .from(browserSession)
    .where(
      and(
        eq(browserSession.organizationId, caller.organizationId),
        ne(browserSession.ownerId, caller.userId),
        isNotNull(browserSession.taskId),
        exists(workerTask(caller.organizationId, browserSession))
      )
    )
    .orderBy(desc(browserSession.createdAt), desc(browserSession.id))
    .limit(20);
  return rows.map(workerSessionView);
}
