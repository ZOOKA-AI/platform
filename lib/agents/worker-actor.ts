import "server-only";

import type { WorkerToolContext } from "@/lib/agents/worker-types";
import { isUuid } from "@/lib/db/tenant";
import type { ConnectorActor } from "@/lib/integrations/actor";
import { integrationActor } from "@/lib/integrations/db-phase";

/** Only a dedicated stored identity column proves who requested a queued task. */
export function storedTaskActor(task: {
  organizationId: string;
  actorUserId?: string | null;
}): ConnectorActor | null {
  const userId = task.actorUserId;
  if (
    typeof userId !== "string" ||
    !isUuid(task.organizationId) ||
    !isUuid(userId)
  ) {
    return null;
  }
  return Object.freeze({
    organizationId: task.organizationId,
    userId,
  });
}

/** Both the tool context and its DB callback must carry the same server identity. */
export function personalWorkerActor(
  context: Pick<WorkerToolContext, "organizationId" | "actor" | "runDb">
): ConnectorActor | null {
  if (!context.actor || !context.runDb) {
    return null;
  }
  const bound = integrationActor(context.runDb, context.organizationId);
  return bound &&
    bound.userId === context.actor.userId &&
    context.actor.organizationId === context.organizationId
    ? storedTaskActor({
        organizationId: bound.organizationId,
        actorUserId: bound.userId,
      })
    : null;
}
