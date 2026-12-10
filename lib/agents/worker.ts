import { isDeepStrictEqual } from "node:util";
import {
  agentAllowsTool,
  permissionsForTool,
  permissionsRequiringApproval,
} from "@/lib/agents/agent-tools";
import {
  claimTask,
  countCrashRecoveries,
  countExecutions,
  finishExecution,
  getTask,
  getTaskDispatchMetadata,
  latestExecution,
  reportLoadedSkill,
  reportTask,
  requestTaskApproval,
  startExecution,
  taskActorCanExecute,
} from "@/lib/agents/command-center";
import { githubRepoInspect, githubRepoProbe } from "@/lib/agents/worker-tools/github-inspect";
import { vercelDeploymentInspect } from "@/lib/agents/worker-tools/vercel-inspect";
import { projectDocumentCreate } from "@/lib/agents/worker-tools/project-document";
import { studioPromoVideo } from "@/lib/agents/worker-tools/studio-promo";
import { studioAiGenerate } from "@/lib/agents/worker-tools/studio-ai-generate";
import { workspaceReadinessInspect } from "@/lib/agents/worker-tools/workspace-readiness";
import { loadSkill } from "@/lib/agents/worker-tools/load-skill";
import { dailyEvolutionCycle } from "@/lib/agents/worker-tools/daily-evolution";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import type { SkillSnapshot } from "@/lib/agents/skill-snapshot";
import { HEARTBEAT_MS, heartbeat, idempotencyKey, leaseDeadline } from "@/lib/agents/worker-lease";
import { INTERNAL_WRITE_TOOLS, PERSONAL_CREDENTIAL_TOOLS } from "@/lib/agents/worker-types";
import type { WorkerTool } from "@/lib/agents/worker-types";
import { namedGithubProbePayload } from "@/lib/agents/named-github-probe";
import { toolPayloadFor } from "@/lib/agents/tool-payload";
import { runAfterResponseInTenant } from "@/lib/db/tenant-client";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { storedTaskActor } from "@/lib/agents/worker-actor";
import { reserveTaskAgentUsage } from "@/lib/agents/task-admission";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";
import { bindIntegrationActor, integrationDbPhases, type IntegrationDbPhase } from "@/lib/integrations/db-phase";

/**
 * The first real execution worker.
 *
 * It exists to make one sentence true: a task recorded as completed was executed
 * by this runner, with a named tool, and the tool's own answer is what the record
 * contains. Everything else here is in service of that:
 *
 * - the claim is a conditional UPDATE, so two workers cannot run the same task;
 * - a partial unique index refuses a second in-flight attempt even if the
 *   application logic were wrong;
 * - only read-only tools from the registry can run at all;
 * - the tool gets a timeout and an abort signal;
 * - the task is re-read after the tool returns, so a cancellation that arrived
 *   mid-flight wins over the result;
 * - a failure, a timeout or an empty result is reported as failure, never as
 *   completion;
 * - attempts are counted, so a broken task cannot be retried for ever.
 */

interface WorkerAgent {
  id: string;
  organizationId: string;
  /**
   * The agent's stored tool assignment.
   *
   * Required, not optional-by-accident: `runTask` enforces it before claiming, so a caller that forgets to
   * pass it denies instead of running. The HTTP route checks the same policy first for a clean 403; this is
   * the second gate, and it is the one that holds when the queue was filled by something other than the route.
   */
  allowedTools?: unknown;
  updateWithoutApproval?: boolean;
  deleteWithoutApproval?: boolean;
  sendMessagesWithoutApproval?: boolean;
}

import { browserTaskRun } from "./worker-tools/browser-task";
import { skillRun } from "./worker-tools/skill-run";
import {
  connectorCatalog,
  connectorLink,
  connectorRead,
  connectorStatus,
} from "./worker-tools/connectors";
import {
  studioAssetList,
  studioAudioEdit,
  studioBackgroundRemove,
  studioImageEdit,
  studioNarration,
  studioVideoRender,
} from "./worker-tools/studio-media";

export const WORKER_TOOLS: Record<string, WorkerTool> = {
  [githubRepoInspect.name]: githubRepoInspect,
  [githubRepoProbe.name]: githubRepoProbe,
  [vercelDeploymentInspect.name]: vercelDeploymentInspect,
  [workspaceReadinessInspect.name]: workspaceReadinessInspect,
  [loadSkill.name]: loadSkill,
  [projectDocumentCreate.name]: projectDocumentCreate,
  [dailyEvolutionCycle.name]: dailyEvolutionCycle,
  browser_task_run: browserTaskRun,
  studio_asset_list: studioAssetList,
  studio_image_edit: studioImageEdit,
  studio_background_remove: studioBackgroundRemove,
  studio_video_render: studioVideoRender,
  studio_promo_video: studioPromoVideo,
  studio_ai_generate: studioAiGenerate,
  studio_narration: studioNarration,
  studio_audio_edit: studioAudioEdit,
  // Connector skills: the chat surface could inspect and call integrations, a
  // queued task could not. Read-only tools, and connector_link returns a path,
  // never a token.
  [connectorCatalog.name]: connectorCatalog,
  [connectorStatus.name]: connectorStatus,
  [connectorRead.name]: connectorRead,
  [connectorLink.name]: connectorLink,
  // Runs a catalog skill by executing its declared read-only tools (lib/skills/ops-catalog.ts).
  // Every step is checked against the agent's own assignment: it composes, it never widens.
  [skillRun.name]: skillRun,
};

export class WorkerRefusal extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "WorkerRefusal";
  }
}

export interface WorkerOutcome {
  ok: boolean;
  taskId: string;
  executionId: string | null;
  status: string;
  tool: string;
  error?: string;
  summary?: string;
  /** What the tool produced, so a caller can name the artefact instead of guessing it. */
  evidence?: Record<string, unknown> | null;
}

/** Attempts lost to a dead worker that are not charged to the tool's attempt budget. */
export const FREE_CRASH_RETRIES = 2;

class StartRejected extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export async function runTask(
  agent: WorkerAgent,
  input: {
    taskId: string;
    tool: string;
    payload?: Record<string, unknown>;
    fetchImpl?: typeof fetch;
    /**
     * Runs one database step. A standalone worker passes a function that opens a short tenant
     * transaction per step, so its claim, lease and heartbeats commit as they happen and another
     * process can see a live lease (and recover a dead one). Wrapping the whole run in one
     * transaction hid all of that until the end (#464 review). Request handlers, already inside
     * their own tenant scope, leave it unset and nothing changes for them.
     */
    step?: <T>(work: () => Promise<T>) => Promise<T>;
  }
): Promise<WorkerOutcome> {
  const tool = WORKER_TOOLS[input.tool];
  // The task is loaded through the authenticated agent's workspace. Personal
  // work switches to the stored person's short DB phases after this read.
  let step = input.step ?? (<T>(work: () => Promise<T>) =>
    commanderActiveDb() ? work() : runAfterResponseInTenant({ organizationId: agent.organizationId, userId: null }, work));

  // Second gate. The route already refused a disallowed tool, but the route is not the only way work
  // arrives: a task row inserted straight into the queue reaches this function with no HTTP decision behind
  // it. Enforcing here means the executor, not the caller, owns the answer.
  if (!agentAllowsTool({ allowedTools: agent.allowedTools }, input.tool)) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: input.tool,
      error: "tool_not_assigned",
    };
  }

  // Read-only is the default. A writing tool may run only when it is on the explicit internal
  // list and says of itself that it writes nothing but this platform's own tenant-scoped rows.
  const mayRun =
    Boolean(tool) &&
    (tool.readOnly ||
      (tool.internalWrite === true && INTERNAL_WRITE_TOOLS.has(tool.name)));
  if (!tool || !mayRun) {
    // Refused before any claim: an unknown or writing tool must not take a task.
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: input.tool,
      error: "tool_not_authorized",
    };
  }

  const personal = PERSONAL_CREDENTIAL_TOOLS.has(tool.name);
  let dispatch;
  try {
    dispatch = await getTaskDispatchMetadata({ organizationId: agent.organizationId, taskId: input.taskId, agentId: agent.id });
  } catch {
    return {
      ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
      error: "task_dispatch_context_unavailable",
    };
  }
  if (!dispatch) return {
    ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name, error: "task_not_found",
  };
  const actor = storedTaskActor(dispatch);
  if (personal && commanderActiveDb()) return {
    ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
    error: "task_requires_unscoped_execution",
  };
  if (actor && !commanderActiveDb()) step = integrationDbPhases(actor);
  const task = await step(() => getTask({ organizationId: agent.organizationId, taskId: input.taskId }));
  if (!task) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "task_not_found",
    };
  }

  const storedPayload = task.payload as Record<string, unknown> | null;
  const isStoredProbe = storedPayload?.tool === "github_repo_probe";
  if (
    isStoredProbe &&
    (input.tool !== "github_repo_probe" ||
      !namedGithubProbePayload.safeParse(storedPayload).success ||
      (input.payload !== undefined &&
        !isDeepStrictEqual(input.payload, storedPayload)))
  ) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: input.tool,
      error: "stored_probe_mismatch",
    };
  }

  // A dispatcher may choose a queue entry, never reinterpret what it declares.
  // Check both directions before the personal-tool branch: an internal tool
  // must not complete a personal task while skipping its admission safeguards.
  if (typeof storedPayload?.tool === "string" && storedPayload.tool !== tool.name) {
    return {
      ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
      error: "stored_task_mismatch",
      summary: "Run this task with the exact tool it declares.",
    };
  }

  if (actor && task.actorUserId !== actor.userId) return {
    ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name, error: "task_actor_not_authorized",
  };
  let runDb: IntegrationDbPhase | undefined;
  let executionAdmitted = false;
  if (personal) {
    if (!actor) {
      return {
        ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
        error: "task_actor_required",
        summary: "This task has no verified account owner. Recreate it from your signed-in account.",
      };
    }
    // Provider I/O must not sit inside a caller-owned transaction. All entrypoints
    // dispatch unscoped and the callback below commits each database phase.
    if (commanderActiveDb()) {
      return {
        ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
        error: "task_requires_unscoped_execution",
      };
    }
    const actorDb = integrationDbPhases(actor);
    if (!(await actorDb(() => taskActorCanExecute(actor.organizationId, actor.userId, tool.name)))) {
      return {
        ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
        error: "task_actor_not_authorized",
      };
    }
    step = actorDb;
    // Check membership again when resolving credentials, including after an
    // approval wait or a recovered attempt. A removed/demoted user cannot keep
    // running through an old task or an agent service key.
    runDb = bindIntegrationActor(actor, (work) => actorDb(async () => {
      if (!(await taskActorCanExecute(actor.organizationId, actor.userId, tool.name))) {
        throw new WorkerRefusal("task_actor_not_authorized", "The task owner's workspace access has changed.");
      }
      const current = await getTask({ organizationId: actor.organizationId, taskId: input.taskId, viewerUserId: actor.userId });
      if (!current || current.actorUserId !== actor.userId ||
        !["pending", "in_progress"].includes(current.status) ||
        (executionAdmitted && (current.status !== "in_progress" || current.ownerAgentId !== agent.id))) {
        throw new WorkerRefusal("task_not_active", "This task is no longer active.");
      }
      if (await isEmergencyStopped(actor.organizationId)) {
        throw new WorkerRefusal("emergency_stop", "This workspace has stopped Agent execution.");
      }
      return work();
    }));
  }

  const pinnedPayload = personal && storedPayload ? toolPayloadFor(tool.name, storedPayload) : null;
  if (personal && (storedPayload?.tool !== tool.name || (
    input.payload !== undefined && !isDeepStrictEqual(input.payload, storedPayload) && !isDeepStrictEqual(input.payload, pinnedPayload)
  ))) {
    return {
      ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
      error: "stored_task_mismatch",
      summary: "Recreate this task with its exact tool and inputs before running it.",
    };
  }
  const effectivePayload = isStoredProbe && storedPayload ? storedPayload
    : personal ? pinnedPayload! : input.payload ?? storedPayload ?? {};
  // External account mutations always require approval of this exact stored
  // command, even when a legacy agent setting permits unattended updates.
  const permissions = personal && !tool.readOnly
    ? permissionsForTool(input.tool, effectivePayload).filter((permission) => permission !== "read")
    : permissionsRequiringApproval(input.tool, effectivePayload, agent);
  if (permissions.length > 0) {
    const approval = await step(() =>
      requestTaskApproval(agent, {
        organizationId: agent.organizationId,
        taskId: input.taskId,
        permissions,
        tool: input.tool,
        payload: effectivePayload,
      })
    );
    if (approval.outcome !== "approved") {
      const error =
        approval.outcome === "rejected"
          ? "approval_rejected"
          : approval.outcome === "not_found"
            ? "task_not_found"
            : approval.outcome === "not_pending"
              ? "task_not_pending"
              : "approval_required";
      return {
        ok: false,
        taskId: input.taskId,
        executionId: null,
        status:
          approval.outcome === "pending" ? "awaiting_approval" : "rejected",
        tool: input.tool,
        error,
      };
    }
  }

  // Entitlement reconciliation may contact Stripe: resolve it after DB phases
  // have committed. A previously reserved last quota unit is reusable, so paid
  // entitlement is distinct from the remaining allowance checked under lock.
  const entitlements = personal ? await getWorkspaceEntitlements(agent.organizationId, runDb!) : null;
  if (personal && (!entitlements?.isPaid || entitlements.plan === "free")) {
    return {
      ok: false, taskId: input.taskId, executionId: null, status: "rejected", tool: tool.name,
      error: "agent_mode_required",
    };
  }

  const attempts = await step(() => countExecutions(agent.organizationId, input.taskId));
  // Up to FREE_CRASH_RETRIES attempts lost to a dead worker do not count against the tool's
  // budget, so recovery after a crash actually re-runs the task; past that they count, so a task
  // that keeps killing workers still ends blocked instead of looping. Numbering (attempt and
  // idempotency key) keeps using every attempt, so keys never repeat.
  const crashes = await step(() =>
    countCrashRecoveries(agent.organizationId, input.taskId)
  );
  const chargeable = attempts - Math.min(crashes, FREE_CRASH_RETRIES);
  // Claim, retry-limit decision and the initial execution with its lease commit together in one
  // step. Committed separately, a crash between them would leave an in_progress task with no
  // execution and no lease, which neither dispatch (pending only) nor lease recovery can find.
  const begun = await step(async () => {
    // The workspace emergency stop also binds the persistent worker, not only the HTTP claim route:
    // a stopped workspace's queued tasks stay queued and untouched.
    if (await isEmergencyStopped(agent.organizationId)) {
      return { kind: "rejected" as const, error: "emergency_stop" };
    }
    if (personal && actor && !(await taskActorCanExecute(actor.organizationId, actor.userId, tool.name))) {
      return { kind: "rejected" as const, error: "task_actor_not_authorized" };
    }
    const claim = await claimTask(agent as never, input.taskId);
    if (!claim.ok) {
      return { kind: "rejected" as const, error: claim.error };
    }

    if (chargeable >= tool.maxAttempts) {
      // Claimed so that ownership is unambiguous, then blocked rather than retried
      // for ever. Counted attempts include this refusal, so the limit is a ceiling.
      await reportTask(agent as never, {
        taskId: input.taskId,
        status: "blocked",
        evidence: `Retry limit reached: ${attempts} attempt(s) for ${tool.name}. Escalated instead of retried.`,
      });
      return { kind: "blocked" as const };
    }

    if (personal && actor && entitlements) {
      const admission = await reserveTaskAgentUsage({
        organizationId: actor.organizationId, userId: actor.userId,
        taskId: input.taskId, agentId: agent.id,
        limit: workspacePlans[entitlements.plan].monthlyAgentRuns,
      });
      if (!admission.ok) throw new StartRejected(admission.error);
    }

    const started = await startExecution({
      organizationId: agent.organizationId,
      taskId: input.taskId,
      agentId: agent.id,
      tool: tool.name,
      attempt: attempts + 1,
      leaseExpiresAt: leaseDeadline(),
      idempotencyKey: idempotencyKey(input.taskId, tool.name, attempts + 1),
    });
    if (!started.ok) {
      // Another worker holds this task. Throwing rolls the claim back where the step is a
      // transaction, so this worker writes nothing.
      throw new StartRejected(started.error);
    }
    return { kind: "started" as const, execution: started.execution };
  }).catch((error: unknown) => {
    if (error instanceof StartRejected) {
      return { kind: "rejected" as const, error: error.code };
    }
    throw error;
  });

  if (begun.kind === "rejected") {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: begun.error,
    };
  }
  if (begun.kind === "blocked") {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "blocked",
      tool: tool.name,
      error: "retry_limit_reached",
    };
  }
  const started = { execution: begun.execution };
  executionAdmitted = true;

  const executionId = started.execution.id;
  const beganAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), tool.timeoutMs);
  // Proof of life while the tool works, so a six-second read does not look like
  // a dead worker, and a frozen one stops looking alive within the lease.
  const beat = setInterval(() => {
    step(() => heartbeat(executionId, agent.organizationId)).catch(
      () => undefined
    );
  }, HEARTBEAT_MS);

  let aborted = false;
  try {
    const executeTool = () => tool.run({
      organizationId: agent.organizationId,
      agentId: agent.id,
      taskId: input.taskId,
      actor: actor ?? undefined,
      runDb,
      // The task is the record of what was asked for. A caller that claims by task id, or one
      // that lets the worker take the next queued task, gets that task's own inputs.
      // Personal commands always use the pinned normalized payload; caller input
      // can only replay those exact values.
      payload: effectivePayload,
      signal: controller.signal,
      fetchImpl: input.fetchImpl ?? fetch,
      // skill_run checks every step against this assignment (#554).
      allowedTools: agent.allowedTools,
    });
    const result = await (personal ? executeTool() : step(executeTool));
    const durationMs = Date.now() - beganAt;

    // A cancellation that landed while the tool was working outranks the result.
    const current = await step(() =>
      getTask({
        organizationId: agent.organizationId,
        taskId: input.taskId,
      })
    );
    if (current?.status === "cancelled") {
      await step(() =>
        finishExecution({
          organizationId: agent.organizationId,
          executionId,
          status: "cancelled",
          durationMs,
          resultSummary: result.summary,
          error: "cancelled_during_execution",
        })
      );
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "cancelled",
        tool: tool.name,
        error: "cancelled_during_execution",
      };
    }

    if (!result.ok) {
      const closed = await step(() =>
        finishExecution({
          organizationId: agent.organizationId,
          executionId,
          status: "failed",
          durationMs,
          resultSummary: result.summary,
          error: result.error,
        })
      );
      // Only the worker that still owned the attempt may settle the task. A stale worker whose
      // lease expired would otherwise fail a task recovery has already requeued for someone else.
      if (closed) {
        await step(() =>
          reportTask(agent as never, {
            taskId: input.taskId,
            status: "failed",
            evidence:
              `${tool.name} failed: ${result.error}. ${result.summary}`.slice(
                0,
                4000
              ),
          })
        );
      }
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "failed",
        tool: tool.name,
        error: result.error,
        summary: result.summary,
      };
    }

    // Success is only ever declared here, with the tool's own answer in hand.
    // Prove we still own this attempt before claiming anything. If recovery has
    // already closed it, this returns null and the worker says so instead of
    // completing work that has been declared abandoned.
    const stillOurs = await step(() =>
      heartbeat(executionId, agent.organizationId)
    );
    if (!stillOurs) {
      await step(() =>
        finishExecution({
          organizationId: agent.organizationId,
          executionId,
          status: "cancelled",
          durationMs,
          error: "lease_lost",
        })
      ).catch(() => undefined);
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "failed",
        tool: tool.name,
        error: "lease_lost",
        summary:
          "The attempt's lease expired before it could report; recovery owns it now.",
      };
    }

    const reported =
      tool.name === loadSkill.name
        ? await step(() =>
            reportLoadedSkill(agent as never, {
              taskId: input.taskId,
              ...(result.evidence as SkillSnapshot),
            })
          )
        : await step(() =>
            reportTask(agent as never, {
              taskId: input.taskId,
              status: "completed",
              evidence: JSON.stringify({
                tool: tool.name,
                summary: result.summary,
                result: result.evidence,
              }).slice(0, 8000),
            })
          );
    if (!reported) {
      // The task moved out from under us (cancelled or already settled). The
      // execution is recorded as cancelled; nothing claims a completion.
      await step(() =>
        finishExecution({
          organizationId: agent.organizationId,
          executionId,
          status: "cancelled",
          durationMs,
          resultSummary: result.summary,
          error: "task_settled_before_report",
        })
      );
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "cancelled",
        tool: tool.name,
        error: "task_settled_before_report",
      };
    }

    await step(() =>
      finishExecution({
        organizationId: agent.organizationId,
        executionId,
        status: "succeeded",
        durationMs,
        resultSummary: result.summary,
        evidenceRef: `execution:${executionId}`,
      })
    );

    return {
      ok: true,
      taskId: input.taskId,
      executionId,
      status: "completed",
      tool: tool.name,
      /*
       * The tool's own evidence travels back with the answer, not only into the execution row.
       * A caller that receives "it worked" without the artefact id has to guess which asset was made,
       * and guessing is how a result gets attached to the wrong thing.
       */
      evidence:
        (result.evidence as Record<string, unknown> | undefined) ?? null,
      summary: result.summary,
    };
  } catch (error) {
    const durationMs = Date.now() - beganAt;
    aborted = controller.signal.aborted;
    // Driver errors can contain SQL and bound parameters. The inspection is
    // user-visible, so surface a stable reason rather than the raw query.
    const inspectionFailed = tool.name === "workspace_readiness_inspect";
    const message = inspectionFailed
      ? "workspace_readiness_unavailable"
      : error instanceof Error
        ? error.message
        : String(error);
    const closed = await step(() =>
      finishExecution({
        organizationId: agent.organizationId,
        executionId,
        status: aborted ? "timed_out" : "failed",
        durationMs,
        error: aborted
          ? `timeout_after_${tool.timeoutMs}ms`
          : message.slice(0, 2000),
      })
    );
    if (closed) {
      await step(() =>
        reportTask(agent as never, {
          taskId: input.taskId,
          status: "failed",
          evidence: aborted
            ? `${tool.name} timed out after ${tool.timeoutMs}ms.`
            : `${tool.name} threw: ${message}`.slice(0, 4000),
        })
      );
    }
    return {
      ok: false,
      taskId: input.taskId,
      executionId,
      status: aborted ? "timed_out" : "failed",
      tool: tool.name,
      error: aborted
        ? "timeout"
        : inspectionFailed
          ? "workspace_readiness_unavailable"
          : error instanceof WorkerRefusal
            ? error.code
            : "tool_error",
    };
  } finally {
    clearTimeout(timer);
    clearInterval(beat);
  }
}

/** Where chat and the console read the truth about a task's last attempt. */
export async function executionReport(organizationId: string, taskId: string) {
  const execution = await latestExecution(organizationId, taskId);
  if (!execution) {
    return null;
  }
  return {
    tool: execution.tool,
    attempt: execution.attempt,
    status: execution.status,
    startedAt: execution.startedAt,
    finishedAt: execution.finishedAt,
    durationMs: execution.durationMs,
    resultSummary: execution.resultSummary,
    evidenceRef: execution.evidenceRef,
    error: execution.error,
  };
}
