import "server-only";

import {
  failPendingTask,
  getTask,
  taskActorCanExecute,
} from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { storedTaskActor } from "@/lib/agents/worker-actor";

/** Service dispatch metadata may enter an actor phase, never write private evidence directly. */
export async function parkPendingTaskInActorScope(
  metadata: {
    id: string;
    organizationId: string;
    actorUserId: string | null;
    ownerAgentId: string | null;
  },
  tool: string,
  reason: string
): Promise<boolean> {
  const actor = storedTaskActor(metadata);
  if (metadata.actorUserId && !actor) {
    return false;
  }
  const viewerUserId = actor?.userId ?? null;
  return withCommanderScope(
    metadata.organizationId,
    async () => {
      if (
        actor &&
        !(await taskActorCanExecute(actor.organizationId, actor.userId, tool))
      ) {
        return false;
      }
      const current = await getTask({
        organizationId: metadata.organizationId,
        taskId: metadata.id,
        viewerUserId,
      });
      if (
        !current ||
        current.actorUserId !== metadata.actorUserId ||
        current.ownerAgentId !== metadata.ownerAgentId ||
        current.status !== "pending" ||
        (current.payload as Record<string, unknown> | null)?.tool !== tool
      ) {
        return false;
      }
      return Boolean(
        await failPendingTask({
          organizationId: metadata.organizationId,
          taskId: metadata.id,
          viewerUserId,
          status: "blocked",
          reason,
        })
      );
    },
    viewerUserId
  );
}
