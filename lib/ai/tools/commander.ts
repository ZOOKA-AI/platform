import { tool } from "ai";
import { z } from "zod";
import { createTask, getTask, listTasks } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { liveExecutorCount } from "@/lib/agents/executor-liveness";
import { completedSkillSnapshot } from "@/lib/agents/skill-snapshot";
import {
  type DeclaredTaskPayload,
  declaredTaskPayload,
} from "@/lib/agents/tool-payload";
import { executionReport } from "@/lib/agents/worker";
import { PERSONAL_CREDENTIAL_TOOLS } from "@/lib/agents/worker-types";
import { checkStuckTasks } from "@/lib/ops/owner-alerts";

/**
 * The bridge between a conversation and real work.
 *
 * The rule this file exists to enforce: a sentence in the chat is not a result.
 * The model may create a task and read its true state, and that is all. There is
 * no tool here that marks a task complete, records a report, or writes a
 * decision, because completion has to come from an agent that actually ran and
 * from the approval gate that authorised it. A model with no completion tool
 * cannot invent a completion.
 *
 * Consequences the model is told about explicitly, in the tool descriptions:
 * creating a task returns `queued`, never `done`, and reading a task reports what
 * the database says even when that disagrees with what the conversation implies.
 */
export function createCommanderTools(input: {
  organizationId: string;
  userId: string;
  canManage: boolean;
  /** Validated Agent mode for this conversation turn, supplied only by the server. */
  agentAccessAuthorized?: boolean;
  /** Already-reserved authenticated Agent turn, supplied only by the server. */
  agentUsageReservationId?: string | null;
}) {
  const createdBy = `user:${input.userId.slice(0, 8)}`;

  /** Every task read goes through the tenant scope, never the shared handle. */
  const scoped = <T>(work: () => Promise<T>) =>
    withCommanderScope(input.organizationId, work, input.userId);

  return {
    createExecutionTask: tool({
      description:
        "Put real work into this workspace's execution queue, where an agent claims and runs it. Use it whenever the user asks for something to be done rather than explained and no permitted direct tool does that work; prefer the direct tool when one does. For an existing task or approval follow-up, use getExecutionStatus instead of creating a duplicate. Never include a raw credential in the title, instruction, or payload. It returns the created task's id and its true status, which is always 'pending' at this point, and output: null because nothing has run yet: never report the work as finished, never show an output or result for it, and tell the user the task is queued and give them the id. When it returns ok: false with reason no_live_executor, no task was created: say plainly that the work was not run and not queued, and give the reason.",
      inputSchema: z.object({
        title: z
          .string()
          .min(3)
          .max(200)
          .describe("Short imperative title, e.g. 'Run the test suite'"),
        instruction: z
          .string()
          .min(10)
          .max(4000)
          .describe(
            "The requested supported operation and scope, without passwords, access tokens, or other raw credentials"
          ),
        priority: z.enum(["low", "normal", "high", "critical"]).optional(),
        approvalRequired: z
          .boolean()
          .optional()
          .describe(
            "True for anything that changes production, spends money or touches credentials"
          ),
        payload: declaredTaskPayload
          .optional()
          .describe(
            "Declare an explicitly requested GitHub access probe by secret name, or load_skill with an ordered list of workspace skill names. Never include a credential value."
          ),
      }),
      execute: async ({
        title,
        instruction,
        priority,
        approvalRequired,
        payload,
      }: {
        title: string;
        instruction: string;
        priority?: "low" | "normal" | "high" | "critical";
        approvalRequired?: boolean;
        payload?: DeclaredTaskPayload;
      }) => {
        if (!input.canManage) {
          return {
            ok: false,
            error:
              "Only the workspace owner or an admin can create execution tasks. Explain this to the user; do not claim the work was queued.",
          };
        }
        if (
          payload !== undefined &&
          !declaredTaskPayload.safeParse(payload).success
        ) {
          return { ok: false, error: "Invalid execution task payload." };
        }
        if (
          payload &&
          PERSONAL_CREDENTIAL_TOOLS.has(payload.tool) &&
          input.agentAccessAuthorized !== true
        ) {
          return {
            ok: false,
            code: "agent_mode_required",
            error:
              "Switch to Agent mode to queue this personal account task. Chat can read your connected accounts synchronously.",
          };
        }
        // A task nobody can claim is not "queued", it is lost: check for a live executor first.
        // Tasks left pending with nobody to claim them alert the owner (throttled per instance).
        checkStuckTasks().catch(() => undefined);
        let liveExecutors = 0;
        try {
          liveExecutors = await scoped(() =>
            liveExecutorCount(input.organizationId)
          );
        } catch {
          liveExecutors = 0;
        }
        // No external worker: the app can still run a task that names one of its own tools,
        // as an agent of this workspace that is allowed that tool.
        let inProcessTool: string | null = null;
        if (liveExecutors === 0) {
          try {
            const dispatch = await import("@/lib/agents/in-process-dispatch");
            const tool = dispatch.namedWorkerTool(
              title,
              instruction,
              payload as Record<string, unknown> | undefined
            );
            if (
              tool &&
              (await scoped(() =>
                dispatch.canRunInProcess(input.organizationId, tool)
              ))
            ) {
              inProcessTool = tool;
            }
          } catch {
            inProcessTool = null;
          }
        }
        if (liveExecutors === 0 && !inProcessTool) {
          return {
            ok: false,
            queued: false,
            reason: "no_live_executor",
            output: null,
            error:
              "No task was created: no execution agent or worker has reported in for this workspace in the last 10 minutes, so nothing could pick the work up. Tell the user the work was NOT run and NOT queued; do not show any output or claim a result. If the request was to run code, say that code execution is not available here right now.",
          };
        }
        const task = await scoped(() =>
          createTask({
            organizationId: input.organizationId,
            actorUserId: input.userId,
            agentUsageReservationId: input.agentUsageReservationId ?? null,
            title,
            instruction,
            priority: priority ?? "normal",
            approvalRequired: approvalRequired ?? false,
            payload:
              inProcessTool && !payload
                ? { tool: inProcessTool }
                : (payload ?? null),
            createdBy,
          })
        );
        if (inProcessTool) {
          const dispatch = await import("@/lib/agents/in-process-dispatch");
          dispatch.startInBackground(
            input.organizationId,
            task.id,
            input.userId
          );
        }
        return {
          ok: true,
          taskId: task.id,
          status: task.status,
          approvalRequired: task.approvalRequired,
          // Nothing has run, so there is no output; an explicit null leaves no gap to fill in.
          output: null,
          // Spelled out so the model has no room to describe this as finished.
          note: task.approvalRequired
            ? "Queued and gated: it will not run until an owner or admin approves it in the Commander approvals screen."
            : inProcessTool
              ? "Queued inside the app: it starts now if this workspace is below its limit of running tasks, otherwise it waits for the next scheduler pass. Nothing has finished yet: read getExecutionStatus before saying it is done."
              : "Queued. No agent has run it yet; this status comes from the database.",
        };
      },
    }),

    getExecutionStatus: tool({
      description:
        "Read the true current state of one execution task from the database. Use it before telling the user whether their work is done, failed, blocked or still waiting, and quote the status you were given rather than the one you expected.",
      inputSchema: z.object({
        taskId: z
          .string()
          .uuid()
          .describe("The task id returned by createExecutionTask"),
      }),
      execute: async ({ taskId }: { taskId: string }) => {
        const task = await scoped(() =>
          getTask({ organizationId: input.organizationId, taskId })
        );
        if (!task) {
          return {
            ok: false,
            error:
              "No such task in this workspace. Say you cannot find it; do not guess a status.",
          };
        }
        // Same scope as the task read above. The first version called this on the
        // shared handle, which is a cross-tenant read in production and a hard
        // failure under enforced row-level security.
        const run = await scoped(() =>
          executionReport(input.organizationId, task.id)
        );
        const skillSnapshot = completedSkillSnapshot(task, run);
        return {
          ok: true,
          taskId: task.id,
          title: task.title,
          status: task.status,
          lastExecution: run,
          ownerAgentId: task.ownerAgentId,
          reportedAt: task.reportedAt,
          lastError: (task as { error?: string | null }).error ?? null,
          approvalRequired: task.approvalRequired,
          ...(skillSnapshot ? { skillSnapshot } : {}),
          // The one honest sentence about completion available to the model.
          completion:
            task.status === "completed" && run?.status === "succeeded"
              ? "Recorded as completed, with a verified tool execution behind it."
              : task.status === "completed"
                ? "Marked completed, but no successful execution is recorded: treat this as unverified and say so."
                : "Not completed. This is the database's own status.",
        };
      },
    }),

    listExecutionTasks: tool({
      description:
        "List this workspace's recent execution tasks, newest first. Use it when the user asks what is running, what failed, or what is waiting for approval.",
      inputSchema: z.object({
        status: z
          .enum(["pending", "in_progress", "completed", "failed", "blocked"])
          .optional()
          .describe("Optional filter by state"),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      execute: async ({
        status,
        limit,
      }: {
        status?: string;
        limit?: number;
      }) => {
        const tasks = await scoped(() =>
          listTasks({
            organizationId: input.organizationId,
            status,
            limit: limit ?? 10,
          })
        );
        return {
          ok: true,
          count: tasks.length,
          tasks: tasks.map((task) => ({
            taskId: task.id,
            title: task.title,
            status: task.status,
            createdAt: task.createdAt,
            reportedAt: task.reportedAt,
          })),
        };
      },
    }),
  };
}
