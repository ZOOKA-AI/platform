import "server-only";

import {
  agentIdentityForTask,
  firstAgentIdentityWithTool,
  getTask,
  settleRefusedTask,
} from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { toolPayloadFor } from "@/lib/agents/tool-payload";
import { runTask, WORKER_TOOLS, type WorkerOutcome } from "@/lib/agents/worker";

/**
 * Runs one known task of one workspace, always within that workspace's tenant scope.
 *
 * The cross-tenant scheduler deliberately refuses the production database (its platform connection
 * must never point at it), so production work that a workspace owner starts, or that the daily cron
 * queues for an enrolled workspace, needs a path that never selects across tenants. This is it: the
 * task id is already known, the workspace is the caller's, and the worker's own claim, lease,
 * emergency stop, tool policy and approval rules all apply unchanged.
 */
export async function runOwnedTask(
  organizationId: string,
  taskId: string,
  userId: string | null = null
): Promise<
  | WorkerOutcome
  | { ok: false; status: "rejected"; taskId: string; error: string }
> {
  const work = await withCommanderScope(
    organizationId,
    async () => {
      const task = await getTask({ organizationId, taskId });
      if (!task) {
        return {
          ok: false as const,
          status: "rejected" as const,
          taskId,
          error: "task_not_found",
        };
      }
      const payload = (task.payload ?? {}) as Record<string, unknown>;
      const tool =
        typeof payload.tool === "string" && WORKER_TOOLS[payload.tool]
          ? payload.tool
          : null;
      if (!tool) {
        return {
          ok: false as const,
          status: "rejected" as const,
          taskId,
          error: "task_has_no_tool",
        };
      }
      // An assigned task runs as its agent or not at all. An unassigned one runs as an
      // active agent that is already allowed this tool, so the worker's own gate passes.
      const agent = task.ownerAgentId
        ? await agentIdentityForTask(organizationId, task.ownerAgentId)
        : await firstAgentIdentityWithTool(organizationId, tool);
      if (!agent) {
        return {
          ok: false as const,
          status: "rejected" as const,
          taskId,
          error: task.ownerAgentId ? "no_agent_identity" : "no_agent_with_tool",
        };
      }
      const toolInput = {
        taskId,
        tool,
        payload: toolPayloadFor(tool, payload),
      };
      // skill_run includes the readiness read, so it takes the same committed-step path.
      if (tool !== "workspace_readiness_inspect" && tool !== "skill_run") {
        return {
          kind: "inline" as const,
          outcome: await runTask(agent as never, toolInput),
        };
      }
      return { kind: "inspection" as const, agent, toolInput };
    },
    userId
  );

  if (work.kind !== "inline" && work.kind !== "inspection") {
    return work;
  }
  if (work.kind === "inline") {
    return work.outcome;
  }
  // Commit an inspector attempt before its independent read. If PostgreSQL
  // aborts that read, record the failure in a fresh tenant-scoped transaction.
  return runTask(work.agent as never, {
    ...work.toolInput,
    step: (perform) => withCommanderScope(organizationId, perform, userId),
  });
}

/** Refusals that waiting cannot fix: the task is closed as failed so every screen agrees. */
export const FINAL_REFUSALS = new Set([
  "no_agent_with_tool",
  "no_agent_identity",
  "tool_not_assigned",
  "task_has_no_tool",
]);

/**
 * After the immediate run, the task's own status, with a final refusal recorded on the task.
 * A refusal that can clear by itself (emergency stop, a busy worker) leaves the task pending.
 */
export async function taskStatusAfterRun(
  organizationId: string,
  taskId: string,
  ranNow: unknown
): Promise<string | null> {
  return withCommanderScope(organizationId, async () => {
    const outcome = (ranNow ?? {}) as { ok?: unknown; error?: unknown };
    const reason = typeof outcome.error === "string" ? outcome.error : null;
    if (outcome.ok !== true && reason && FINAL_REFUSALS.has(reason)) {
      return settleRefusedTask({ organizationId, taskId, reason });
    }
    const task = await getTask({ organizationId, taskId });
    return task?.status ?? null;
  });
}
