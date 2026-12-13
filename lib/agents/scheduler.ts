import { sql } from "drizzle-orm";
import { withPlatformClient } from "@/lib/db/platform-client";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import {
  agentIdentityForTask,
  failPendingTask,
  firstAgentIdentityWithTool,
} from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { materialiseDueSchedules } from "./schedule";
import { toolPayloadFor } from "./tool-payload";
import { reclaimExpiredLeases } from "@/lib/agents/worker-lease";
import { workspaceQueue } from "@/lib/agents/queue-candidates";
import { runTask, WORKER_TOOLS } from "@/lib/agents/worker";
import { skillBundleNames, skillName } from "@/lib/workspace/skills/validation";

/**
 * The scheduler: chooses what runs next, then hands each task to its own
 * workspace's transaction.
 *
 * There is no persistent process on this platform, so scheduling is an HTTP call
 * that does a bounded amount of work and returns. Overlap is prevented by a
 * session-scoped advisory lock taken on a dedicated connection, not by a flag:
 * two invocations arriving together cannot both hold it.
 */

const LOCK_KEY = 8135713;

export type SchedulerConfig = {
  perOrganizationLimit: number;
  globalLimit: number;
  batchSize: number;
  /** The fallback tool, used only for a task that names none of its own. */
  tool: string;
  /**
   * One workspace's queue, run on the owner's request.
   *
   * The platform pass selects across tenants; this one never leaves the workspace that asked,
   * so an owner pressing "run" cannot execute another tenant's work.
   */
  organizationId?: string;
  /** Injected in tests so a scheduling pass never reaches the network. */
  fetchImpl?: typeof fetch;
};

export type SchedulerResult = {
  ran: boolean;
  reason?: string;
  schedulerRunId?: string;
  reclaimed: number;
  attempted: number;
  succeeded: number;
  failed: number;
  skipped: number;
  outcomes: Array<{ taskId: string; organizationId: string; status: string; tool?: string; error?: string }>;
};

export function schedulerConfig(overrides: Partial<SchedulerConfig> = {}): SchedulerConfig {
  return {
    // Two tasks of one workspace may run side by side, four in all per pass. Each task still
    // claims its own row and execution, so overlap never runs the same task twice.
    perOrganizationLimit: Number(process.env.SCHEDULER_PER_ORG_LIMIT ?? 2),
    globalLimit: Number(process.env.SCHEDULER_GLOBAL_LIMIT ?? 4),
    batchSize: Number(process.env.SCHEDULER_BATCH_SIZE ?? 4),
    tool: process.env.SCHEDULER_TOOL ?? "github_repo_inspect",
    ...overrides,
  };
}

type Candidate = {
  id: string;
  organizationId: string;
  createdAt: Date;
  payload: Record<string, unknown> | null;
  title?: string | null;
  instruction?: string | null;
  ownerAgentId?: string | null;
};

/**
 * The tool a task asks for.
 *
 * A task carries the tool the action declared (`payload.tool`). The pass used to run every task
 * with one configured tool instead, so a readiness report executed the repository inspector:
 * the task said one thing and the worker did another. A task naming a tool the worker does not
 * implement falls back rather than silently running the wrong one.
 */
export function toolForTask(task: Candidate, config: SchedulerConfig) {
  const declared = task.payload && typeof task.payload.tool === "string" ? task.payload.tool : null;
  if (declared && WORKER_TOOLS[declared]) return declared;
  // A task written by a person names its tool in words, not in a payload (the task form sends
  // none). Defaulting to the repository inspector made a readiness check fail on a GitHub token
  // it never needed. The first tool the text names, in the order it appears, wins; a task that
  // names none keeps the configured fallback.
  const text = `${task.title ?? ""}\n${task.instruction ?? ""}`;
  let best: { name: string; at: number } | null = null;
  for (const name of Object.keys(WORKER_TOOLS)) {
    const at = text.indexOf(name);
    if (at >= 0 && (best === null || at < best.at)) best = { name, at };
  }
  return best ? best.name : config.tool;
}

/** Trims to a maximum length without cutting a surrogate pair in half. */
function clip(value: string, max: number): string {
  const chars = Array.from(value.trim().replace(/\s+/g, " "));
  return chars.length > max ? chars.slice(0, max).join("").trim() : chars.join("");
}

/**
 * Arguments for a tool chosen from the task's own words.
 *
 * A task created from the form carries only a title and an instruction. When its tool is
 * inferred from that text, the tool still needs its arguments: the readiness report
 * refused every such task with invalid_label (seen in production on 2026-11-21, task
 * ec235d80). The title is the label the person already wrote; nothing is invented. An
 * explicit payload value always wins over these.
 */
export function argumentsFromText(tool: string, task: Candidate): Record<string, unknown> {
  if (tool === "skill_run") {
    // The skill must be named ("skill_run <skill-id>"); nothing is guessed. Without a name
    // skill_run reports unknown_skill rather than running a default.
    const text = `${task.title ?? ""}\n${task.instruction ?? ""}`;
    const matches = [...text.matchAll(/\bskill_run[ \t]+([a-z0-9]+(?:-[a-z0-9]+)*)(?![a-zA-Z0-9_-])/g)];
    if (matches.length !== 1 || matches[0][1].length > 64) return {};
    const label = clip(task.title ?? "", 60);
    return {
      skillId: matches[0][1],
      mode: "read_only",
      toolPayloads: { workspace_readiness_inspect: { label: label.length >= 3 ? label : "Platform audit" } },
    };
  }
  if (tool === "load_skill") {
    const text = `${task.title ?? ""}\n${task.instruction ?? ""}`;
    const matches = [...text.matchAll(/\bload_skill[ \t]+([a-z0-9-]+(?:,[a-z0-9-]+)*)(?![a-zA-Z0-9_,-])/g)];
    if (matches.length !== 1) return {};
    const names = matches[0][1].split(",");
    if (names.length === 1 && skillName.safeParse(names[0]).success) return { name: names[0] };
    if (skillBundleNames.safeParse(names).success) return { names };
    return {};
  }
  const title = clip(task.title ?? "", 120);
  const instruction = clip(task.instruction ?? "", 2000);
  if (tool === "workspace_readiness_inspect" && title.length >= 3) {
    return { label: clip(title, 60) };
  }
  if (tool === "project_document_create") {
    const args: Record<string, unknown> = {};
    if (title.length >= 3) args.title = title;
    if (instruction.length >= 20) args.brief = instruction;
    return args;
  }
  return {};
}

/**
 * Fair selection, round by round: every workspace gets its oldest task before any workspace gets a
 * second, and a workspace never goes past its own concurrency limit (running plus chosen).
 *
 * The first version stopped after one task per workspace whatever the limit, so raising
 * perOrganizationLimit changed nothing and one workspace's queue moved one task per pass.
 */
export function selectFairly(
  candidates: Candidate[],
  runningByOrg: Map<string, number>,
  config: Pick<SchedulerConfig, "perOrganizationLimit" | "batchSize">,
  capacity: number
): Candidate[] {
  const limit = Math.max(0, Math.min(config.batchSize, capacity));
  const chosen: Candidate[] = [];
  if (limit === 0) return chosen;

  // Oldest first within each workspace; workspaces in the order of their oldest task.
  const byOrg = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const list = byOrg.get(candidate.organizationId);
    if (list) list.push(candidate);
    else byOrg.set(candidate.organizationId, [candidate]);
  }
  const taken = new Map<string, number>();
  let progressed = true;
  while (chosen.length < limit && progressed) {
    progressed = false;
    for (const [organizationId, list] of byOrg) {
      if (chosen.length >= limit) break;
      const already = (runningByOrg.get(organizationId) ?? 0) + (taken.get(organizationId) ?? 0);
      if (already >= config.perOrganizationLimit) continue;
      const next = list.shift();
      if (!next) continue;
      taken.set(organizationId, (taken.get(organizationId) ?? 0) + 1);
      chosen.push(next);
      progressed = true;
    }
  }
  return chosen;
}

// Only refusals that cannot clear on their own leave the queue. A task waiting
// for approval (approval_required) or one that lost a claim race to another
// worker is not failed: it either proceeds after approval or is owned elsewhere.
const PERMANENT_PRE_CLAIM_REFUSALS = new Set([
  "no_agent_with_tool",
  "tool_not_assigned",
  "tool_not_authorized",
  "stored_probe_mismatch",
  "approval_rejected",
]);

export function isPermanentPreClaimRefusal(outcome: {
  status: string;
  executionId: string | null;
  error?: string;
}) {
  return (
    outcome.status === "rejected" &&
    !outcome.executionId &&
    outcome.error !== undefined &&
    PERMANENT_PRE_CLAIM_REFUSALS.has(outcome.error)
  );
}

async function failPreClaimRejection(task: Candidate, error: string | undefined) {
  await withCommanderScope(task.organizationId, () =>
    failPendingTask({
      organizationId: task.organizationId,
      taskId: task.id,
      reason: `Rejected before claim: ${error ?? "unknown_error"}`,
    })
  );
}

/** Read one workspace queue with an explicit transaction in both rollout modes. */
export async function readWorkspaceQueue(organizationId: string, limit: number) {
  const read = () => workspaceQueue(organizationId, limit);
  return tenantScopeEnabled()
    ? withCommanderScope(organizationId, read)
    : runInTenantPhase({ organizationId, userId: null }, async () => {
        // Even during the shared-connection rollout, provide a transaction-local
        // tenant id for roles that enforce RLS. Explicit filters still apply.
        const db = commanderActiveDb() as { execute: (query: unknown) => Promise<unknown> } | null;
        if (!db) throw new Error("queue_database_scope_missing");
        await db.execute(sql`select set_config('app.organization_id', ${organizationId}, true)`);
        return read();
      });
}

export async function runScheduler(overrides: Partial<SchedulerConfig> = {}): Promise<SchedulerResult> {
  const config = schedulerConfig(overrides);

  return withPlatformClient(async (sql) => {
    const lock = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${LOCK_KEY}) as ok`;
    if (!lock[0]?.ok) {
      return {
        ran: false,
        reason: "overlapping_run",
        reclaimed: 0,
        attempted: 0,
        succeeded: 0,
        failed: 0,
        skipped: 0,
        outcomes: [],
      };
    }

    const runId = (
      await sql<{ id: string }[]>`insert into "SchedulerRun" (status) values ('running') returning id`
    )[0].id;

    try {
      // 1. Repair first: a task whose worker died must not block its workspace.
      const expired = await sql<
        { id: string; taskId: string; organizationId: string; tool: string }[]
      >`select id, "taskId", "organizationId", tool from "AgentExecution"
        where status = 'running' and "leaseExpiresAt" is not null and "leaseExpiresAt" < now()
        limit 50`;
      // Recurring schedules become tasks before anything is dispatched, inside this pass and
    // under the same advisory lock. A second scheduler cannot duplicate a slot: the work is
    // an INSERT that relies on the unique ("scheduleId", "scheduledFor") index, not on this
    // lock being the only writer.
    let materialised = { created: 0, advanced: 0, skipped: 0 };
    let materialiseError: string | null = null;
    try {
      materialised = await materialiseDueSchedules({});
    } catch (error) {
      // A schedule that cannot be materialised must not stop execution of the tasks that
      // already exist; it is reported in the run row instead.
      materialiseError = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      console.error(JSON.stringify({ event: "schedule_materialisation_failed" }));
    }

    const repaired = await reclaimExpiredLeases(
        withCommanderScope,
        expired.map((row) => ({ executionId: row.id, taskId: row.taskId, organizationId: row.organizationId, tool: row.tool })),
        (tool) => WORKER_TOOLS[tool]?.readOnly === true
      );

      // 2. Capacity, from what is actually running.
      const running = await sql<{ organizationId: string; n: number }[]>`
        select "organizationId", count(*)::int as n from "AgentExecution"
        where status = 'running' group by 1`;
      const runningByOrg = new Map(running.map((row) => [row.organizationId, Number(row.n)]));
      const totalRunning = running.reduce((sum, row) => sum + Number(row.n), 0);
      const capacity = Math.max(0, config.globalLimit - totalRunning);

      if (capacity === 0) {
        await sql`update "SchedulerRun" set status='idle', "finishedAt"=now(),
                  "reclaimedCount"=${repaired.length},
                  detail=${sql.json({ reason: "global_limit_reached", totalRunning, materialised, materialiseError })}
                  where id = ${runId}`;
        return {
          ran: true,
          reason: "global_limit_reached",
          schedulerRunId: runId,
          reclaimed: repaired.length,
          attempted: 0,
          succeeded: 0,
          failed: 0,
          skipped: 0,
          outcomes: [],
        };
      }

      // 3. Candidates. The cross-tenant connection only finds which workspaces have pending work,
      // oldest first; each workspace then lists its own runnable tasks inside its tenant scope,
      // leaving out work held by an undecided approval and every task of a stopped workspace.
      const limit = Math.max(0, Math.min(config.batchSize, capacity));
      const workspaces = config.organizationId
        ? [{ organizationId: config.organizationId }]
        : await sql<{ organizationId: string }[]>`
            select "organizationId", min("createdAt") as oldest from "AgentTask"
            where status = 'pending' group by 1 order by 2 asc limit ${Math.max(20, config.batchSize * 10)}`;
      const candidates: Candidate[] = [];
      const queueSummary = { workspaces: 0, withRunnable: 0, runnable: 0, waitingApproval: 0, stopped: 0 };
      for (const { organizationId } of workspaces) {
        // Enough workspaces have work to fill the batch one task each; the rest wait their turn.
        if (queueSummary.withRunnable >= limit) break;
        const room = Math.max(0, config.perOrganizationLimit - (runningByOrg.get(organizationId) ?? 0));
        const queue = await readWorkspaceQueue(organizationId, room);
        queueSummary.workspaces += 1;
        queueSummary.waitingApproval += queue.waitingApproval;
        if (queue.stopped) queueSummary.stopped += 1;
        if (queue.runnable.length > 0) queueSummary.withRunnable += 1;
        queueSummary.runnable += queue.runnable.length;
        candidates.push(...queue.runnable);
      }
      const chosen = selectFairly(candidates, runningByOrg, config, capacity);

      // 4. Each task runs inside its own workspace's transaction. The chosen tasks run side by
      // side: they are distinct rows, each claimed atomically, and the batch is already bounded by
      // the global and per-workspace limits. One task's failure is its own outcome; it does not
      // stop the others or the pass.
      const dispatchOne = async (task: Candidate): Promise<SchedulerResult["outcomes"][number]> => {
        const tool = toolForTask(task, config);
        // An assigned task runs as its agent or not at all. An unassigned one runs as an
        // active agent already allowed its tool (never the internal inspector), instead of
        // the oldest agent whatever its tools.
        const agent = await withCommanderScope(task.organizationId, () =>
          task.ownerAgentId
            ? agentIdentityForTask(task.organizationId, task.ownerAgentId)
            : firstAgentIdentityWithTool(task.organizationId, tool)
        );
        if (!agent) {
          const error = task.ownerAgentId ? "owner_agent_unavailable" : "no_agent_with_tool";
          await failPreClaimRejection(task, error);
          // An assigned agent that is gone or disabled is not silently replaced by another one.
          return { taskId: task.id, organizationId: task.organizationId, status: "rejected", error };
        }
        if (tool === "github_repo_inspect" && task.payload?.secretName !== undefined) {
          await failPreClaimRejection(task, "named_secret_not_supported");
          return {
            taskId: task.id,
            organizationId: task.organizationId,
            status: "rejected",
            tool,
            error: "named_secret_not_supported",
          };
        }
        const outcome = await withCommanderScope(task.organizationId, () =>
          runTask(agent as never, {
            taskId: task.id,
            tool,
            fetchImpl: config.fetchImpl,
            payload: task.payload?.tool === "github_repo_probe"
              ? task.payload
              : toolPayloadFor(tool, {
                  ...(task.payload?.tool === "load_skill" ? {} : argumentsFromText(tool, task)),
                  ...(task.payload ?? {}),
                }),
          })
        );
        if (isPermanentPreClaimRefusal(outcome)) {
          await failPreClaimRejection(task, outcome.error);
        }
        return {
          taskId: outcome.taskId,
          organizationId: task.organizationId,
          status: outcome.status,
          tool,
          error: outcome.error,
        };
      };
      const settled = await Promise.allSettled(chosen.map((task) => dispatchOne(task)));
      const outcomes: SchedulerResult["outcomes"] = settled.map((result, i) => {
        if (result.status === "fulfilled") return result.value;
        // A fixed code only: the exception text may carry tenant data.
        console.error(JSON.stringify({ event: "scheduler_dispatch_failed" }));
        return {
          taskId: chosen[i].id,
          organizationId: chosen[i].organizationId,
          status: "error",
          error: "dispatch_failed",
        };
      });

      const succeeded = outcomes.filter((o) => o.status === "completed").length;
      const failed = outcomes.filter(
        (o) => o.status === "failed" || o.status === "timed_out" || o.status === "error"
      ).length;
      const skipped = chosen.length - succeeded - failed;

      await sql`update "SchedulerRun" set status='finished', "finishedAt"=now(),
                "claimedCount"=${chosen.length}, "succeededCount"=${succeeded},
                "failedCount"=${failed}, "skippedCount"=${skipped},
                "reclaimedCount"=${repaired.length},
                detail=${sql.json({ config, queue: queueSummary, outcomes, repaired, materialised, materialiseError })}
                where id = ${runId}`;

      return {
        ran: true,
        schedulerRunId: runId,
        reclaimed: repaired.length,
        attempted: chosen.length,
        succeeded,
        failed,
        skipped,
        outcomes,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await sql`update "SchedulerRun" set status='failed', "finishedAt"=now(), error=${message.slice(0, 2000)}
                where id = ${runId}`.catch(() => {});
      throw error;
    } finally {
      await sql`select pg_advisory_unlock(${LOCK_KEY})`.catch(() => {});
    }
  });
}
