import "server-only";

import { agentIdentityForTask, getTask, getTaskDispatchMetadata } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { toolPayloadFor } from "@/lib/agents/tool-payload";
import { runTask, WORKER_TOOLS, type WorkerOutcome } from "@/lib/agents/worker";

/**
 * Runs one known task using short database phases in its own workspace.
 *
 * The cross-tenant scheduler deliberately refuses the production database (its platform connection
 * must never point at it), so production work that a workspace owner starts, or that the daily cron
 * queues for an enrolled workspace, needs a path that never selects across tenants. This is it: the
 * task id is already known, the workspace is the caller's, and the worker's own claim, lease,
 * emergency stop, tool policy and approval rules all apply unchanged.
 */
export async function runOwnedTask(
  organizationId: string,
  taskId: string
): Promise<
  | WorkerOutcome
  | { ok: false; status: "rejected"; taskId: string; error: string }
> {
  const metadata = await getTaskDispatchMetadata({ organizationId, taskId });
  if (!metadata) return { ok: false, status: "rejected", taskId, error: "task_not_found" };
  const prepared = await withCommanderScope(organizationId, async () => {
    const task = await getTask({ organizationId, taskId });
    if (!task)
      return {
        ok: false as const,
        status: "rejected" as const,
        taskId,
        error: "task_not_found",
      };
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const tool =
      typeof payload.tool === "string" && WORKER_TOOLS[payload.tool]
        ? payload.tool
        : null;
    if (!tool)
      return {
        ok: false as const,
        status: "rejected" as const,
        taskId,
        error: "task_has_no_tool",
      };
    const agent = await agentIdentityForTask(
      organizationId,
      task.ownerAgentId ?? null
    );
    if (!agent)
      return {
        ok: false as const,
        status: "rejected" as const,
        taskId,
        error: "no_agent_identity",
      };
    return { ok: true as const, agent, tool, payload };
  }, metadata.actorUserId);
  if (!prepared.ok) return prepared;
  // The stored actor is loaded again by runTask; the dispatcher never supplies
  // or substitutes a user identity, including when an admin resumes this task.
  return runTask(prepared.agent as never, {
    taskId,
    tool: prepared.tool,
    payload: prepared.tool === "github_repo_probe" ? prepared.payload : toolPayloadFor(prepared.tool, prepared.payload),
  });
}
