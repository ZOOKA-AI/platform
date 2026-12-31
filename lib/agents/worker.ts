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
  reportTask,
  requestTaskApproval,
  settleWorkerFailure,
  settleWorkerSuccess,
  startExecution,
  taskActorCanExecute,
} from "@/lib/agents/command-center";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import { namedGithubProbePayload } from "@/lib/agents/named-github-probe";
import { reserveTaskAgentUsage } from "@/lib/agents/task-admission";
import { toolPayloadFor } from "@/lib/agents/tool-payload";
import { storedTaskActor } from "@/lib/agents/worker-actor";
import {
  HEARTBEAT_MS,
  heartbeat,
  idempotencyKey,
  LEASE_MS,
} from "@/lib/agents/worker-lease";
import { dailyEvolutionCycle } from "@/lib/agents/worker-tools/daily-evolution";
import {
  githubRepoInspect,
  githubRepoProbe,
} from "@/lib/agents/worker-tools/github-inspect";
import { loadSkill } from "@/lib/agents/worker-tools/load-skill";
import { projectDocumentCreate } from "@/lib/agents/worker-tools/project-document";
import { studioAiGenerate } from "@/lib/agents/worker-tools/studio-ai-generate";
import { studioPromoVideo } from "@/lib/agents/worker-tools/studio-promo";
import { vercelDeploymentInspect } from "@/lib/agents/worker-tools/vercel-inspect";
import { workspaceReadinessInspect } from "@/lib/agents/worker-tools/workspace-readiness";
import type { WorkerTool } from "@/lib/agents/worker-types";
import {
  INTERNAL_WRITE_TOOLS,
  PERSONAL_CREDENTIAL_TOOLS,
} from "@/lib/agents/worker-types";
import { runAfterResponseInTenant } from "@/lib/db/tenant-client";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import {
  bindIntegrationActor,
  type IntegrationDbPhase,
  integrationDbPhases,
} from "@/lib/integrations/db-phase";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";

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
import {
  connectorCatalog,
  connectorLink,
  connectorRead,
  connectorStatus,
} from "./worker-tools/connectors";
import { skillRun } from "./worker-tools/skill-run";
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

// Tool-returned failure text may contain provider responses or SQL parameters.
// Only known fixed codes and bounded HTTP status codes cross the evidence boundary.
const SAFE_TOOL_FAILURE_CODES = new Set([
  "aborted",
  "approval_rejected",
  "approval_required",
  "asset_not_found",
  "audio_not_found",
  "bad_repo_name",
  "cancelled",
  "consequential_step_requires_approval",
  "download_failed",
  "duplicate_in_flight",
  "emergency_stop",
  "empty_script",
  "future_date",
  "github_probe_failed",
  "image_not_found",
  "instruction_understood_as_nothing",
  "invalid_brief",
  "invalid_label",
  "invalid_output_count",
  "invalid_payload",
  "invalid_steps",
  "invalid_title",
  "logo_not_found",
  "mode_not_allowed",
  "named_secret_not_supported",
  "no_connect_route",
  "no_output",
  "no_scenes",
  "not_configured",
  "not_connected",
  "credential_missing",
  "credential_malformed",
  "credential_unreadable",
  "credential_expired",
  "actor_required",
  "platform_credential_not_enabled",
  "skill_not_found",
  "project_required",
  "prompt_required",
  "provider_failed",
  "provider_missing",
  "quote_mismatch",
  "repo_not_authorized",
  "repo_not_found",
  "repo_not_in_installation",
  "skill_not_ready",
  "skill_steps_failed",
  "skill_tools_not_assigned",
  "spend_not_authorized",
  "start_url_required",
  "still_running",
  "submit_requires_task",
  "tool_refused",
  "unknown_operation",
  "unknown_project",
  "unknown_provider",
  "unknown_skill",
  "unsafe_output_url",
]);
function safeToolFailureCode(value: string): string {
  return SAFE_TOOL_FAILURE_CODES.has(value) ||
    /^(github|vercel)_[1-5][0-9]{2}$/.test(value)
    ? value
    : "tool_failed";
}

function safeFailureSummary(
  tool: string,
  code: string,
  summary: string
): string {
  if (tool !== "skill_run" || code !== "skill_steps_failed") {
    return "The tool reported a failure.";
  }
  const match =
    /^\[platform-audit\] Platform Audit: ([0-4])\/4 steps passed\. (.+)$/.exec(
      summary
    );
  if (!match) {
    return "The tool reported a failure.";
  }
  const allowed = new Set([
    "workspace_readiness_inspect",
    "vercel_deployment_inspect",
    "github_repo_inspect",
    "connector_status",
  ]);
  const failures = match[2].split("; ");
  const seen = new Set<string>();
  const safe = [] as string[];
  for (const failure of failures) {
    const item = /^([a-z_]+): ([^;\r\n]+)$/.exec(failure);
    if (!item || !allowed.has(item[1]) || seen.has(item[1])) {
      return "The tool reported a failure.";
    }
    seen.add(item[1]);
    safe.push(`${item[1]}: ${safeToolFailureCode(item[2])}`);
  }
  if (safe.length !== 4 - Number(match[1])) {
    return "The tool reported a failure.";
  }
  return `[platform-audit] Platform Audit: ${match[1]}/4 steps passed. ${safe.join("; ")}`;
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
    /**
     * Whether the workspace may start one more run, decided in the same step as the claim. Callers
     * that pass it also pass a `step` that is one real transaction (`admittedStep`), so the decision
     * and the claim it admits commit together.
     */
    admission?: () => Promise<boolean>;
    /** Monotonic performance.now() deadline for starting tool I/O. */
    dispatchDeadline?: number;
  }
): Promise<WorkerOutcome> {
  const tool = WORKER_TOOLS[input.tool];
  // The task is loaded through the authenticated agent's workspace. Personal
  // work switches to the stored person's short DB phases after this read.
  let step =
    input.step ??
    (<T>(work: () => Promise<T>) =>
      commanderActiveDb()
        ? work()
        : runAfterResponseInTenant(
            { organizationId: agent.organizationId, userId: null },
            work
          ));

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
  let dispatch: Awaited<ReturnType<typeof getTaskDispatchMetadata>>;
  try {
    dispatch = await getTaskDispatchMetadata({
      organizationId: agent.organizationId,
      taskId: input.taskId,
      agentId: agent.id,
    });
  } catch {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "task_dispatch_context_unavailable",
    };
  }
  if (!dispatch) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "task_not_found",
    };
  }
  const actor = storedTaskActor(dispatch);
  if (personal && commanderActiveDb()) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "task_requires_unscoped_execution",
    };
  }
  if (actor && !commanderActiveDb()) {
    step = integrationDbPhases(actor);
  }
  const task = await step(() =>
    getTask({ organizationId: agent.organizationId, taskId: input.taskId })
  );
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
  if (
    typeof storedPayload?.tool === "string" &&
    storedPayload.tool !== tool.name
  ) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "stored_task_mismatch",
      summary: "Run this task with the exact tool it declares.",
    };
  }

  if (actor && task.actorUserId !== actor.userId) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "task_actor_not_authorized",
    };
  }
  let runDb: IntegrationDbPhase | undefined;
  let executionAdmitted = false;
  if (personal) {
    if (!actor) {
      return {
        ok: false,
        taskId: input.taskId,
        executionId: null,
        status: "rejected",
        tool: tool.name,
        error: "task_actor_required",
        summary:
          "This task has no verified account owner. Recreate it from your signed-in account.",
      };
    }
    // Provider I/O must not sit inside a caller-owned transaction. All entrypoints
    // dispatch unscoped and the callback below commits each database phase.
    if (commanderActiveDb()) {
      return {
        ok: false,
        taskId: input.taskId,
        executionId: null,
        status: "rejected",
        tool: tool.name,
        error: "task_requires_unscoped_execution",
      };
    }
    const actorDb = integrationDbPhases(actor);
    if (
      !(await actorDb(() =>
        taskActorCanExecute(actor.organizationId, actor.userId, tool.name)
      ))
    ) {
      return {
        ok: false,
        taskId: input.taskId,
        executionId: null,
        status: "rejected",
        tool: tool.name,
        error: "task_actor_not_authorized",
      };
    }
    step = actorDb;
    // Check membership again when resolving credentials, including after an
    // approval wait or a recovered attempt. A removed/demoted user cannot keep
    // running through an old task or an agent service key.
    runDb = bindIntegrationActor(actor, (work) =>
      actorDb(async () => {
        if (
          !(await taskActorCanExecute(
            actor.organizationId,
            actor.userId,
            tool.name
          ))
        ) {
          throw new WorkerRefusal(
            "task_actor_not_authorized",
            "The task owner's workspace access has changed."
          );
        }
        const current = await getTask({
          organizationId: actor.organizationId,
          taskId: input.taskId,
          viewerUserId: actor.userId,
        });
        if (
          !current ||
          current.actorUserId !== actor.userId ||
          !["pending", "in_progress"].includes(current.status) ||
          (executionAdmitted &&
            (current.status !== "in_progress" ||
              current.ownerAgentId !== agent.id))
        ) {
          throw new WorkerRefusal(
            "task_not_active",
            "This task is no longer active."
          );
        }
        if (await isEmergencyStopped(actor.organizationId)) {
          throw new WorkerRefusal(
            "emergency_stop",
            "This workspace has stopped Agent execution."
          );
        }
        return work();
      })
    );
  }

  const pinnedPayload =
    personal && storedPayload ? toolPayloadFor(tool.name, storedPayload) : null;
  if (
    personal &&
    (!pinnedPayload ||
      storedPayload?.tool !== tool.name ||
      (input.payload !== undefined &&
        !isDeepStrictEqual(input.payload, storedPayload) &&
        !isDeepStrictEqual(input.payload, pinnedPayload)))
  ) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "stored_task_mismatch",
      summary:
        "Recreate this task with its exact tool and inputs before running it.",
    };
  }
  const effectivePayload =
    isStoredProbe && storedPayload
      ? storedPayload
      : (pinnedPayload ?? input.payload ?? storedPayload ?? {});
  // External account mutations always require approval of this exact stored
  // command, even when a legacy agent setting permits unattended updates.
  const permissions =
    personal && !tool.readOnly
      ? permissionsForTool(input.tool, effectivePayload).filter(
          (permission) => permission !== "read"
        )
      : permissionsRequiringApproval(input.tool, effectivePayload, agent);
  const checkDispatch = async () => {
    if (await isEmergencyStopped(agent.organizationId)) {
      throw new StartRejected("emergency_stop");
    }
    if (
      input.dispatchDeadline !== undefined &&
      (!Number.isFinite(input.dispatchDeadline) ||
        performance.now() >= input.dispatchDeadline)
    ) {
      throw new StartRejected("dispatch_timeout");
    }
  };

  // Entitlement reconciliation may contact Stripe: resolve it after DB phases
  // have committed. A previously reserved last quota unit is reusable, so paid
  // entitlement is distinct from the remaining allowance checked under lock.
  const entitlements =
    personal && runDb
      ? await getWorkspaceEntitlements(agent.organizationId, runDb)
      : null;
  if (personal && (!entitlements?.isPaid || entitlements.plan === "free")) {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: "rejected",
      tool: tool.name,
      error: "agent_mode_required",
    };
  }
  // Claim, retry-limit decision and the initial execution with its lease commit together in one
  // step. Committed separately, a crash between them would leave an in_progress task with no
  // execution and no lease, which neither dispatch (pending only) nor lease recovery can find.
  const begun = await step(async () => {
    // The workspace emergency stop also binds the persistent worker, not only the HTTP claim route:
    // a stopped workspace's queued tasks stay queued and untouched.
    await checkDispatch();
    // A full workspace leaves the task pending; the next pass or start tries again.
    if (input.admission) {
      const admitted = await input.admission();
      await checkDispatch();
      if (!admitted) {
        return { kind: "rejected" as const, error: "workspace_at_capacity" };
      }
    }
    // Hold the approval's task row lock through claim in this same transaction.
    if (permissions.length > 0) {
      const approval = await requestTaskApproval(agent, {
        organizationId: agent.organizationId,
        taskId: input.taskId,
        permissions,
        tool: input.tool,
        payload: effectivePayload,
      });
      // Obtaining the task row lock can itself outlast the dispatch window.
      await checkDispatch();
      if (approval.outcome === "pending") {
        return {
          kind: "awaiting_approval" as const,
          error: "approval_required",
        };
      }
      if (approval.outcome !== "approved") {
        const error =
          approval.outcome === "rejected"
            ? "approval_rejected"
            : approval.outcome === "not_found"
              ? "task_not_found"
              : "task_not_pending";
        return { kind: "rejected" as const, error };
      }
    }
    if (
      personal &&
      actor &&
      !(await taskActorCanExecute(
        actor.organizationId,
        actor.userId,
        tool.name
      ))
    ) {
      return { kind: "rejected" as const, error: "task_actor_not_authorized" };
    }
    const claim = await claimTask(agent as never, input.taskId, {
      ensureManualApproval: Boolean(input.admission),
    });
    if (!claim.ok) {
      return { kind: "rejected" as const, error: claim.error };
    }

    // Only a successful claimant needs execution history. Read it while
    // holding the task lock, after approval. Expired workers may retry a
    // bounded number of times, but attempt numbers are never reused.
    const attempts = await countExecutions(agent.organizationId, input.taskId);
    const crashes = await countCrashRecoveries(
      agent.organizationId,
      input.taskId
    );
    const chargeable = attempts - Math.min(crashes, FREE_CRASH_RETRIES);

    // A task lock can wait beyond the dispatch window. Throw inside this
    // transaction to roll back the claim before any execution is created.
    if (input.admission || input.dispatchDeadline !== undefined) {
      await checkDispatch();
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
        organizationId: actor.organizationId,
        userId: actor.userId,
        taskId: input.taskId,
        agentId: agent.id,
        limit: workspacePlans[entitlements.plan].monthlyAgentRuns,
      });
      if (!admission.ok) {
        throw new StartRejected(admission.error);
      }
    }

    const started = await startExecution({
      organizationId: agent.organizationId,
      taskId: input.taskId,
      agentId: agent.id,
      tool: tool.name,
      attempt: attempts + 1,
      leaseDurationMs: LEASE_MS,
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

  if (begun.kind === "rejected" || begun.kind === "awaiting_approval") {
    return {
      ok: false,
      taskId: input.taskId,
      executionId: null,
      status: begun.kind,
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
  // The timeout bounds the awaited tool phase, not the later durable settlement.
  const toolDeadline = performance.now() + tool.timeoutMs;
  const timer = setTimeout(() => controller.abort(), tool.timeoutMs);
  // Proof of life while the tool works, so a six-second read does not look like
  // a dead worker, and a frozen one stops looking alive within the lease.
  const beat = setInterval(() => {
    if (controller.signal.aborted) {
      return;
    }
    step(() => heartbeat(executionId, agent.organizationId)).catch(
      () => undefined
    );
  }, HEARTBEAT_MS);

  const rejectedSettlement = async (
    durationMs: number
  ): Promise<WorkerOutcome> => {
    const currentTask = await step(() =>
      getTask({ organizationId: agent.organizationId, taskId: input.taskId })
    );
    if (currentTask?.status === "cancelled") {
      await step(() =>
        finishExecution({
          organizationId: agent.organizationId,
          executionId,
          status: "cancelled",
          durationMs,
          error: "cancelled_during_settlement",
        })
      );
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "cancelled",
        tool: tool.name,
        error: "cancelled_during_settlement",
      };
    }
    return {
      ok: false,
      taskId: input.taskId,
      executionId,
      status: "failed",
      tool: tool.name,
      error: "settlement_rejected",
    };
  };

  let aborted = false;
  let toolReturned = false;
  try {
    // A paid provider can accept a request even if the worker later dies.
    // Finish the approval transaction before sending it, and never hold the
    // tenant connection while waiting for the provider's response.
    const phased = tool.name === "studio_ai_generate";
    const dispatch = async () => {
      if (personal || phased) {
        await step(checkDispatch);
      } else {
        await checkDispatch();
      }
      if (controller.signal.aborted || performance.now() >= toolDeadline) {
        throw new Error("tool_timeout");
      }
      const running = tool.run({
        organizationId: agent.organizationId,
        agentId: agent.id,
        taskId: input.taskId,
        actor: actor ?? undefined,
        runDb: personal ? runDb : phased ? input.step : undefined,
        // The task is the record of what was asked for. A caller that claims by task id, or one
        // that lets the worker take the next queued task, gets that task's own inputs; an explicit
        // payload from the caller wins only when it is actually provided, so a scheduler can still
        // re-run a task with different inputs. Named credential probes are pinned to
        // the persisted request so a caller cannot substitute different work.
        payload: effectivePayload,
        signal: controller.signal,
        fetchImpl: input.fetchImpl ?? fetch,
        allowedTools: agent.allowedTools,
      });
      // A stalled read must release the pool slot when the tool ignores abort.
      // Writes keep their own cancellation and commit protocol.
      if (!tool.readOnly) {
        return running;
      }
      const stopped = new Promise<null>((resolve) => {
        if (controller.signal.aborted) {
          resolve(null);
        } else {
          controller.signal.addEventListener("abort", () => resolve(null), {
            once: true,
          });
        }
      });
      return Promise.race([running, stopped]);
    };
    const result = await (personal || phased ? dispatch() : step(dispatch));
    const durationMs = Date.now() - beganAt;
    toolReturned = true;
    aborted = controller.signal.aborted || performance.now() >= toolDeadline;
    clearTimeout(timer);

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

    // Even a fulfilled promise may arrive after a cooperative abort. Use the
    // existing timeout settlement path, not the late result or its evidence.
    if (aborted || result === null) {
      throw new Error("tool_timeout");
    }

    if (!result.ok) {
      const code = safeToolFailureCode(result.error);
      const summary = safeFailureSummary(tool.name, code, result.summary);
      const settled = await step(() =>
        settleWorkerFailure(agent as never, {
          taskId: input.taskId,
          executionId,
          status: "failed",
          durationMs,
          summary,
          error: code,
          evidence: `${tool.name} failed: ${code}.`,
        })
      );
      if (!settled) {
        return await rejectedSettlement(durationMs);
      }
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "failed",
        tool: tool.name,
        error: code,
        summary,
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

    const settled = await step(() =>
      settleWorkerSuccess(agent as never, {
        taskId: input.taskId,
        executionId,
        durationMs,
        tool: tool.name,
        summary: result.summary,
        evidence: result.evidence,
      })
    );
    if (!settled) {
      return await rejectedSettlement(durationMs);
    }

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
    const refused = error instanceof StartRejected ? error.code : undefined;
    if (!toolReturned) {
      aborted = refused
        ? refused === "dispatch_timeout"
        : controller.signal.aborted || performance.now() >= toolDeadline;
    }
    clearTimeout(timer);
    // Driver errors can contain SQL and bound parameters. The inspection is
    // user-visible, so surface a stable reason rather than the raw query.
    const inspectionFailed = tool.name === "workspace_readiness_inspect";
    // Tool and database exceptions can include SQL parameters or credentials.
    // Persist a stable reason, never arbitrary exception text.
    const message = toolReturned
      ? "settlement_failed"
      : inspectionFailed
        ? "workspace_readiness_unavailable"
        : "worker_execution_failed";
    try {
      const settled = await step(() =>
        settleWorkerFailure(agent as never, {
          taskId: input.taskId,
          executionId,
          durationMs,
          status: aborted ? "timed_out" : "failed",
          error:
            refused ??
            (aborted
              ? `timeout_after_${tool.timeoutMs}ms`
              : message.slice(0, 2000)),
          evidence: refused
            ? `Tool start refused: ${refused}.`
            : aborted
              ? `${tool.name} timed out after ${tool.timeoutMs}ms.`
              : toolReturned
                ? `Worker settlement failed: ${message}.`
                : `${tool.name} threw: ${message}`.slice(0, 4000),
        })
      );
      if (!settled) {
        return await rejectedSettlement(durationMs);
      }
    } catch {
      // The database may still be unavailable. Do not leak its exception or
      // claim durable settlement; the live lease remains available for recovery.
      return {
        ok: false,
        taskId: input.taskId,
        executionId,
        status: "failed",
        tool: tool.name,
        error: "settlement_failed",
      };
    }
    return {
      ok: false,
      taskId: input.taskId,
      executionId,
      status: aborted ? "timed_out" : "failed",
      tool: tool.name,
      error:
        refused ??
        (aborted
          ? "timeout"
          : toolReturned
            ? "settlement_failed"
            : inspectionFailed
              ? "workspace_readiness_unavailable"
              : error instanceof WorkerRefusal
                ? error.code
                : "tool_error"),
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
