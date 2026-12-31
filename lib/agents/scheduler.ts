import { sql as statement } from "drizzle-orm";
import { admittedStep, admitWorkspaceRun } from "@/lib/agents/admission";
import {
  agentIdentityForTask,
  failPendingTask,
  firstAgentIdentityWithTool,
  getTask,
} from "@/lib/agents/command-center";
import { workspaceQueue } from "@/lib/agents/queue-candidates";
import { runTask, WORKER_TOOLS } from "@/lib/agents/worker";
import { reclaimExpiredLeases } from "@/lib/agents/worker-lease";
import { withPlatformClient } from "@/lib/db/platform-client";
import { serviceConnectionAvailable, serviceDb } from "@/lib/db/service-client";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { runInTenantTransaction } from "@/lib/db/tenant-client";
import { skillBundleNames, skillName } from "@/lib/workspace/skills/validation";
import { materialiseDueSchedules } from "./schedule";
import { toolPayloadFor } from "./tool-payload";

/**
 * The scheduler: chooses what runs next, then hands each task to its own
 * workspace's transaction.
 *
 * There is no persistent process on this platform, so scheduling is an HTTP call
 * that does a bounded amount of work and returns. Overlap is prevented by a
 * session-scoped advisory lock taken on a dedicated connection, not by a flag:
 * two invocations arriving together cannot both hold it.
 */

const LOCK_KEY = 8_135_713;

export interface SchedulerConfig {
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
  /** A human queue trigger is limited to its own persisted tasks and schedules. */
  viewerUserId?: string;
  /** Injected in tests so a scheduling pass never reaches the network. */
  fetchImpl?: typeof fetch;
  /** Most workspaces one pass reads before it stops and resumes there next time. */
  maxWorkspaceScan: number;
  /** A dispatched task that has not settled by then is reported and left to its lease. */
  dispatchTimeoutMs: number;
}

export type WorkspaceKey = Record<"oldest" | "organizationId", string> & {
  roundEnd?: string;
};

function validKey(value: unknown): WorkspaceKey | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const { oldest, organizationId, roundEnd } = value as Record<string, unknown>;
  if (typeof oldest !== "string" || typeof organizationId !== "string") {
    return null;
  }
  if (
    Number.isNaN(Date.parse(oldest)) ||
    organizationId.length === 0 ||
    organizationId.length > 64
  ) {
    return null;
  }
  // Existing cursors predate roundEnd. Start a new window for those.
  return {
    oldest,
    organizationId,
    roundEnd:
      typeof roundEnd === "string" &&
      roundEnd.length === 26 &&
      roundEnd >= oldest &&
      !Number.isNaN(Date.parse(roundEnd))
        ? roundEnd
        : undefined,
  };
}

type PlatformSql = Parameters<Parameters<typeof withPlatformClient>[0]>[0];

// In restricted deployments, platform may update telemetry but can only
// SELECT the run id. Use the existing reporting role for this projection
// alone. A manual workspace run must never reset the global scan position.
async function resumeKey(sql: PlatformSql, runId: string) {
  if (serviceConnectionAvailable()) {
    const [row] = await serviceDb().execute<{ resume: unknown }>(statement`
      select detail->'queue'->'resumeAfter' as resume from public."SchedulerRun"
      where status = 'finished' and id <> ${runId}
        and detail->'config'->>'organizationId' is null
      order by "startedAt" desc, id desc limit 1`);
    return validKey(row?.resume);
  }
  const [row] = await sql<{ resume: unknown }[]>`
    select detail->'queue'->'resumeAfter' as resume from "SchedulerRun"
    where status = 'finished' and id <> ${runId}
      and detail->'config'->>'organizationId' is null
    order by "startedAt" desc, id desc limit 1`;
  return validKey(row?.resume);
}

/**
 * Workspaces with pending work, ordered by their oldest pending task, read in pages.
 *
 * Finish the saved rotation, then wrap once. The visited set is local to this pass and bounded
 * by maxWorkspaceScan. It never includes the extra key used to detect a full page.
 */
export function workspaceScan(resumeFrom: WorkspaceKey | null) {
  let cursor: WorkspaceKey | null = resumeFrom;
  let wrapped = resumeFrom === null;
  let roundEnd = resumeFrom?.roundEnd;
  const visited = new Set<string>();
  let more = false;
  return {
    get hasMore() {
      return more;
    },
    async next(sql: PlatformSql, size: number): Promise<WorkspaceKey[]> {
      more = false;
      if (size <= 0) {
        return [];
      }
      // Freeze the latest of the oldest timestamps so a moving backlog can't
      // postpone the wrap forever. Compute it before excluding visited keys:
      // they can still be due later in the next pass. Keep microseconds in text.
      const read = () => sql<
        { organizationId: string; oldest: string; roundEnd: string }[]
      >`select "organizationId", to_char(oldest, 'YYYY-MM-DD"T"HH24:MI:SS.US') as oldest,
          to_char(ceiling_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') as "roundEnd"
        from (
          select "organizationId", min("createdAt") as oldest, max(min("createdAt")) over () as ceiling_at
          from "AgentTask" where status = 'pending' and "organizationId" <> 'unclaimed' group by 1
        ) pending
        where true
          ${cursor ? sql`and (oldest, "organizationId") > (${cursor.oldest}::text::timestamp, ${cursor.organizationId}::text)` : sql``}
          ${roundEnd ? sql`and oldest <= ${roundEnd}::text::timestamp` : sql``}
          ${visited.size ? sql`and not (${JSON.stringify([...visited])}::text::jsonb ? "organizationId")` : sql``}
        order by pending.oldest asc, "organizationId" asc limit ${size + 1}`;
      let rows = await read();
      if (rows.length === 0 && !wrapped) {
        wrapped = true;
        roundEnd = undefined;
        cursor = null;
        rows = await read();
      }
      roundEnd ??= rows[0]?.roundEnd;
      more = rows.length > size;
      const page = rows.slice(0, size).map((row) => ({
        organizationId: row.organizationId,
        oldest: row.oldest,
        roundEnd,
      }));
      for (const key of page) {
        visited.add(key.organizationId);
      }
      cursor = page.at(-1) ?? cursor;
      return page;
    },
  };
}

export class DispatchDeadline extends Error {
  constructor() {
    super("dispatch_timeout");
  }
}

export async function withDeadline<T>(
  work: Promise<T>,
  ms: number
): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) {
    return work;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DispatchDeadline()), ms);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export interface SchedulerResult {
  ran: boolean;
  reason?: string;
  schedulerRunId?: string;
  reclaimed: number;
  attempted: number;
  succeeded: number;
  failed: number;
  skipped: number;
  outcomes: Array<{
    taskId: string;
    organizationId: string;
    status: string;
    tool?: string;
    error?: string;
  }>;
}

export function schedulerConfig(
  overrides: Partial<SchedulerConfig> = {}
): SchedulerConfig {
  return {
    // Two tasks of one workspace may run side by side, four in all per pass. Each task still
    // claims its own row and execution, so overlap never runs the same task twice.
    perOrganizationLimit: Number(process.env.SCHEDULER_PER_ORG_LIMIT ?? 2),
    globalLimit: Number(process.env.SCHEDULER_GLOBAL_LIMIT ?? 4),
    batchSize: Number(process.env.SCHEDULER_BATCH_SIZE ?? 4),
    tool: process.env.SCHEDULER_TOOL ?? "github_repo_inspect",
    maxWorkspaceScan: Number(process.env.SCHEDULER_MAX_WORKSPACE_SCAN ?? 100),
    // Under the route's 300 s limit, so the pass always records its outcome and frees its lock.
    dispatchTimeoutMs: Number(
      process.env.SCHEDULER_DISPATCH_TIMEOUT_MS ?? 270_000
    ),
    ...overrides,
  };
}

interface Candidate {
  id: string;
  organizationId: string;
  createdAt: Date;
  payload: Record<string, unknown> | null;
  title?: string | null;
  instruction?: string | null;
  ownerAgentId?: string | null;
  actorUserId?: string | null;
}

/**
 * The tool a task asks for.
 *
 * A task carries the tool the action declared (`payload.tool`). The pass used to run every task
 * with one configured tool instead, so a readiness report executed the repository inspector:
 * the task said one thing and the worker did another. A task naming a tool the worker does not
 * implement falls back rather than silently running the wrong one.
 */
export function toolForTask(task: Candidate, config: SchedulerConfig) {
  const declared =
    task.payload && typeof task.payload.tool === "string"
      ? task.payload.tool
      : null;
  if (declared && WORKER_TOOLS[declared]) {
    return declared;
  }
  // A task written by a person names its tool in words, not in a payload (the task form sends
  // none). Defaulting to the repository inspector made a readiness check fail on a GitHub token
  // it never needed. The first tool the text names, in the order it appears, wins; a task that
  // names none keeps the configured fallback.
  const text = `${task.title ?? ""}\n${task.instruction ?? ""}`;
  let best: { name: string; at: number } | null = null;
  for (const name of Object.keys(WORKER_TOOLS)) {
    const at = text.indexOf(name);
    if (at >= 0 && (best === null || at < best.at)) {
      best = { name, at };
    }
  }
  return best ? best.name : config.tool;
}

/** Trims to a maximum length without cutting a surrogate pair in half. */
function clip(value: string, max: number): string {
  const chars = Array.from(value.trim().replace(/\s+/g, " "));
  return chars.length > max
    ? chars.slice(0, max).join("").trim()
    : chars.join("");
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
export function argumentsFromText(
  tool: string,
  task: Candidate
): Record<string, unknown> {
  if (tool === "skill_run") {
    // The skill must be named ("skill_run <skill-id>"); nothing is guessed. Without a name
    // skill_run reports unknown_skill rather than running a default.
    const text = `${task.title ?? ""}\n${task.instruction ?? ""}`;
    const matches = [
      ...text.matchAll(
        /\bskill_run[ \t]+([a-z0-9]+(?:-[a-z0-9]+)*)(?![a-zA-Z0-9_-])/g
      ),
    ];
    if (matches.length !== 1 || matches[0][1].length > 64) {
      return {};
    }
    const label = clip(task.title ?? "", 60);
    return {
      skillId: matches[0][1],
      mode: "read_only",
      toolPayloads: {
        workspace_readiness_inspect: {
          label: label.length >= 3 ? label : "Platform audit",
        },
      },
    };
  }
  if (tool === "load_skill") {
    const text = `${task.title ?? ""}\n${task.instruction ?? ""}`;
    const matches = [
      ...text.matchAll(
        /\bload_skill[ \t]+([a-z0-9-]+(?:,[a-z0-9-]+)*)(?![a-zA-Z0-9_,-])/g
      ),
    ];
    if (matches.length !== 1) {
      return {};
    }
    const names = matches[0][1].split(",");
    if (names.length === 1 && skillName.safeParse(names[0]).success) {
      return { name: names[0] };
    }
    if (skillBundleNames.safeParse(names).success) {
      return { names };
    }
    return {};
  }
  const title = clip(task.title ?? "", 120);
  const instruction = clip(task.instruction ?? "", 2000);
  if (tool === "workspace_readiness_inspect" && title.length >= 3) {
    return { label: clip(title, 60) };
  }
  if (tool === "project_document_create") {
    const args: Record<string, unknown> = {};
    if (title.length >= 3) {
      args.title = title;
    }
    if (instruction.length >= 20) {
      args.brief = instruction;
    }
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
  if (limit === 0) {
    return chosen;
  }

  // Oldest first within each workspace; workspaces in the order of their oldest task.
  const byOrg = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const list = byOrg.get(candidate.organizationId);
    if (list) {
      list.push(candidate);
    } else {
      byOrg.set(candidate.organizationId, [candidate]);
    }
  }
  const taken = new Map<string, number>();
  let progressed = true;
  while (chosen.length < limit && progressed) {
    progressed = false;
    for (const [organizationId, list] of byOrg) {
      if (chosen.length >= limit) {
        break;
      }
      const already =
        (runningByOrg.get(organizationId) ?? 0) +
        (taken.get(organizationId) ?? 0);
      if (already >= config.perOrganizationLimit) {
        continue;
      }
      const next = list.shift();
      if (!next) {
        continue;
      }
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
  "task_actor_required",
  "task_actor_not_authorized",
  "stored_task_mismatch",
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

async function failPreClaimRejection(
  task: Candidate,
  error: string | undefined
) {
  await admittedStep(
    task.organizationId,
    task.actorUserId ?? null
  )(() =>
    failPendingTask({
      organizationId: task.organizationId,
      taskId: task.id,
      reason: `Rejected before claim: ${error ?? "unknown_error"}`,
    })
  );
}

/** Read one workspace queue with an explicit transaction in both rollout modes. */
export async function readWorkspaceQueue(
  organizationId: string,
  limit: number,
  viewerUserId?: string | null
) {
  return admittedStep(
    organizationId,
    viewerUserId ?? null
  )(() => workspaceQueue(organizationId, limit, viewerUserId));
}

async function readPlatformWorkspaceQueue(
  sql: PlatformSql,
  organizationId: string,
  limit: number
) {
  const queue = await readWorkspaceQueue(organizationId, limit, null);
  if (queue.stopped) {
    return queue;
  }
  // The platform role already has this identity column for recovery. Load
  // instructions, inputs and approvals only after entering each actor's scope.
  const actors = await sql<{ actorUserId: string }[]>`
    select distinct "actorUserId" from "AgentTask"
    where "organizationId" = ${organizationId}
      and status = 'pending' and "actorUserId" is not null`;
  for (const { actorUserId } of actors) {
    const actorQueue = await admittedStep(
      organizationId,
      actorUserId
    )(() => workspaceQueue(organizationId, limit, actorUserId, false));
    if (actorQueue.stopped) {
      return actorQueue;
    }
    queue.waitingApproval += actorQueue.waitingApproval;
    queue.runnable.push(...actorQueue.runnable);
    queue.runnable.sort(
      (a, b) =>
        a.queueTime.localeCompare(b.queueTime) || a.id.localeCompare(b.id)
    );
    queue.runnable.splice(limit);
  }
  return queue;
}

export async function runScheduler(
  overrides: Partial<SchedulerConfig> = {},
  ownerUserId: string | null = null
): Promise<SchedulerResult> {
  const config = schedulerConfig(overrides);
  const viewerUserId = config.viewerUserId ?? ownerUserId;

  return withPlatformClient(async (sql) => {
    const lock = await sql<
      { ok: boolean }[]
    >`select pg_try_advisory_lock(${LOCK_KEY}) as ok`;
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

    // Keep the same scope marker on every terminal outcome, including
    // failures and capacity skips, so a manual run cannot mask a missed cron.
    const scope = { config: { organizationId: config.organizationId } };
    let runId: string | undefined;
    try {
      runId = (
        await sql<
          { id: string }[]
        >`insert into "SchedulerRun" (status) values ('running') returning id`
      )[0].id;

      // 1. Repair first: a task whose worker died must not block its workspace.
      // Migration 0034 uses the same sentinel. Never repair it as a tenant
      // or let those rows crowd real work out of the bounded repair batch.
      const expired = await sql<
        {
          id: string;
          taskId: string;
          organizationId: string;
          tool: string;
          actorUserId: string | null;
        }[]
      >`select e.id, e."taskId", e."organizationId", e.tool, t."actorUserId"
        from "AgentExecution" e
        join "AgentTask" t on t.id=e."taskId" and t."organizationId"=e."organizationId"
        where e.status = 'running' and e."leaseExpiresAt" is not null and e."leaseExpiresAt" < now()
        and e."organizationId" <> 'unclaimed'
        ${config.organizationId ? sql`and e."organizationId" = ${config.organizationId}` : sql``}
        limit 50`;
      // Recurring schedules become tasks before anything is dispatched, inside this pass and
      // under the same advisory lock. A second scheduler cannot duplicate a slot: the work is
      // an INSERT that relies on the unique ("scheduleId", "scheduledFor") index, not on this
      // lock being the only writer.
      const materialised = { created: 0, advanced: 0, skipped: 0 };
      let materialiseError: string | null = null;
      try {
        // The platform channel sees identity-only schedule metadata. Schedule text and
        // task inputs are loaded only inside the stored actor's own transaction.
        const viewer = config.viewerUserId ?? ownerUserId ?? null;
        const schedules = await sql<
          { id: string; organizationId: string; actorUserId: string | null }[]
        >`
          select id, "organizationId", "actorUserId" from "AgentSchedule"
          where enabled=true and "nextRunAt" <= now()
            and (${config.organizationId ?? null}::text is null or "organizationId"=${config.organizationId ?? null})
            and (${viewer}::uuid is null or "actorUserId"=${viewer}::uuid or "actorUserId" is null)
            and ("actorUserId" is not null or tool in (
              'workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle',
              'studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render',
              'studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit'))
          order by "nextRunAt", id limit 50`;
        for (const schedule of schedules) {
          const materialise = () =>
            materialiseDueSchedules({
              organizationId: schedule.organizationId,
              scheduleId: schedule.id,
              viewerUserId: schedule.actorUserId,
            });
          // The manual route may hold its own transaction until the response; the
          // inserts must commit before the separate queue scan can see them.
          const result = tenantScopeEnabled()
            ? await runInTenantTransaction(
                {
                  organizationId: schedule.organizationId,
                  userId: schedule.actorUserId,
                },
                materialise,
                { independent: true }
              )
            : await admittedStep(
                schedule.organizationId,
                schedule.actorUserId
              )(materialise);
          materialised.created += result.created;
          materialised.advanced += result.advanced;
          materialised.skipped += result.skipped;
        }
      } catch {
        // A schedule that cannot be materialised must not stop execution of the tasks
        // that already exist; only a fixed reason is persisted.
        materialiseError = "schedule_materialisation_failed";
        console.error(
          JSON.stringify({ event: "schedule_materialisation_failed" })
        );
      }

      const repaired = await reclaimExpiredLeases(
        (organizationId, work, userId) =>
          admittedStep(organizationId, userId ?? null)(work),
        expired.map((row) => ({
          executionId: row.id,
          taskId: row.taskId,
          organizationId: row.organizationId,
          tool: row.tool,
          actorUserId: row.actorUserId,
        })),
        (tool) => WORKER_TOOLS[tool]?.readOnly === true
      );

      // Match admission: expired leases in other workspaces wait for global
      // repair, but must not consume the current pass's capacity.
      const running = await sql<{ organizationId: string; n: number }[]>`
        select "organizationId", count(*)::int as n from "AgentExecution"
        where status = 'running' and ("leaseExpiresAt" is null or "leaseExpiresAt" > now())
        group by 1`;
      const runningByOrg = new Map(
        running.map((row) => [row.organizationId, Number(row.n)])
      );
      const totalRunning = running.reduce((sum, row) => sum + Number(row.n), 0);
      const capacity = Math.max(0, config.globalLimit - totalRunning);

      if (capacity === 0) {
        await sql`update "SchedulerRun" set status='idle', "finishedAt"=now(),
                  "reclaimedCount"=${repaired.length},
                  detail=${sql.json({ ...scope, reason: "global_limit_reached", totalRunning, materialised, materialiseError })}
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
      const candidates: Candidate[] = [];
      const queueSummary = {
        workspaces: 0,
        withRunnable: 0,
        runnable: 0,
        waitingApproval: 0,
        stopped: 0,
        resumeAfter: null as WorkspaceKey | null,
      };
      const visit = async (organizationId: string) => {
        const room = Math.max(
          0,
          config.perOrganizationLimit - (runningByOrg.get(organizationId) ?? 0)
        );
        const queue = viewerUserId
          ? await readWorkspaceQueue(organizationId, room, viewerUserId)
          : await readPlatformWorkspaceQueue(sql, organizationId, room);
        queueSummary.workspaces += 1;
        queueSummary.waitingApproval += queue.waitingApproval;
        if (queue.stopped) {
          queueSummary.stopped += 1;
        }
        if (queue.runnable.length > 0) {
          queueSummary.withRunnable += 1;
        }
        queueSummary.runnable += queue.runnable.length;
        candidates.push(...queue.runnable);
      };
      if (config.organizationId) {
        await visit(config.organizationId);
      } else {
        // Workspaces are read a page at a time, oldest work first, until enough of them have a
        // runnable task. Workspaces whose work is all held (an undecided approval, an emergency stop)
        // no longer fill a fixed window and hide the ones behind them: the scan pages past them, up
        // to a bounded number per pass, and when it stops at that bound the next pass resumes after
        // the last workspace it read, so every workspace is reached within a few passes.
        const maxScan = Math.max(
          1,
          Number.isFinite(config.maxWorkspaceScan)
            ? config.maxWorkspaceScan
            : 100
        );
        const pageSize = Math.min(Math.max(20, config.batchSize * 10), maxScan);
        const resumeFrom = await resumeKey(sql, runId).catch(() => {
          console.warn(
            JSON.stringify({ event: "scheduler_cursor_unavailable" })
          );
          return null;
        });
        const scan = workspaceScan(resumeFrom);
        let last: WorkspaceKey | null = null;
        let exhausted = false;
        let unread = false;
        while (
          queueSummary.withRunnable < limit &&
          queueSummary.workspaces < maxScan
        ) {
          const page = await scan.next(
            sql,
            Math.min(pageSize, maxScan - queueSummary.workspaces)
          );
          if (page.length === 0) {
            exhausted = true;
            break;
          }
          for (const key of page) {
            if (
              queueSummary.withRunnable >= limit ||
              queueSummary.workspaces >= maxScan
            ) {
              unread = true;
              break;
            }
            await visit(key.organizationId);
            last = key;
          }
        }
        // A held task can keep its workspace first even after successful
        // dispatches. Rotate on a full batch too if later keys are waiting.
        if (
          !exhausted &&
          (queueSummary.withRunnable < limit || unread || scan.hasMore)
        ) {
          queueSummary.resumeAfter = last;
        }
      }
      const chosen = selectFairly(candidates, runningByOrg, config, capacity);

      // 4. Each task runs inside its own workspace's transaction. The chosen tasks run side by
      // side: they are distinct rows, each claimed atomically, and the batch is already bounded by
      // the global and per-workspace limits. One task's failure is its own outcome; it does not
      // stop the others or the pass.
      const dispatchOne = async (
        task: Candidate
      ): Promise<SchedulerResult["outcomes"][number]> => {
        const dispatchDeadline =
          Number.isFinite(config.dispatchTimeoutMs) &&
          config.dispatchTimeoutMs > 0
            ? performance.now() + config.dispatchTimeoutMs
            : undefined;
        const tool = toolForTask(task, config);
        const visible = await admittedStep(
          task.organizationId,
          task.actorUserId ?? null
        )(() =>
          getTask({
            organizationId: task.organizationId,
            taskId: task.id,
            viewerUserId: task.actorUserId ?? null,
          })
        );
        if (!visible) {
          return {
            taskId: task.id,
            organizationId: task.organizationId,
            status: "rejected",
            tool,
            error: "task_actor_not_authorized",
          };
        }
        // An assigned task runs as its agent or not at all. An unassigned one runs as an
        // active agent already allowed its tool (never the internal inspector), instead of
        // the oldest agent whatever its tools.
        const agent = await admittedStep(
          task.organizationId,
          task.actorUserId ?? null
        )(() =>
          task.ownerAgentId
            ? agentIdentityForTask(task.organizationId, task.ownerAgentId)
            : firstAgentIdentityWithTool(task.organizationId, tool)
        );
        if (
          dispatchDeadline !== undefined &&
          performance.now() >= dispatchDeadline
        ) {
          throw new DispatchDeadline();
        }
        if (!agent) {
          const error = task.ownerAgentId
            ? "owner_agent_unavailable"
            : "no_agent_with_tool";
          await failPreClaimRejection(task, error);
          // An assigned agent that is gone or disabled is not silently replaced by another one.
          return {
            taskId: task.id,
            organizationId: task.organizationId,
            status: "rejected",
            error,
          };
        }
        if (
          tool === "github_repo_inspect" &&
          task.payload?.secretName !== undefined
        ) {
          await failPreClaimRejection(task, "named_secret_not_supported");
          return {
            taskId: task.id,
            organizationId: task.organizationId,
            status: "rejected",
            tool,
            error: "named_secret_not_supported",
          };
        }
        // Each step is its own short workspace transaction, and the claim step takes the same
        // admission decision as the chat path, so a chat start racing this pass cannot push the
        // workspace past its limit.
        const outcome = await runTask(agent as never, {
          taskId: task.id,
          tool,
          fetchImpl: config.fetchImpl,
          dispatchDeadline,
          payload:
            task.payload?.tool === "github_repo_probe"
              ? task.payload
              : toolPayloadFor(tool, {
                  ...(task.payload?.tool === "load_skill"
                    ? {}
                    : argumentsFromText(tool, task)),
                  ...(task.payload ?? {}),
                }),
          step: admittedStep(task.organizationId, task.actorUserId ?? null),
          admission: () =>
            admitWorkspaceRun(task.organizationId, config.perOrganizationLimit),
        });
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
      // A tool that ignores its abort signal must not keep this pass, and the lock it holds, waiting
      // for ever. The task's own lease still expires and the repair step reclaims it; only read-only
      // work is ever retried there, so a side-effecting tool is not run twice.
      const settled = await Promise.allSettled(
        chosen.map((task) =>
          withDeadline(dispatchOne(task), config.dispatchTimeoutMs)
        )
      );
      const outcomes: SchedulerResult["outcomes"] = settled.map((result, i) => {
        if (result.status === "fulfilled") {
          return result.value;
        }
        // A fixed code only: the exception text may carry tenant data.
        const timedOut = result.reason instanceof DispatchDeadline;
        console.error(
          JSON.stringify({
            event: timedOut
              ? "scheduler_dispatch_timeout"
              : "scheduler_dispatch_failed",
          })
        );
        return {
          taskId: chosen[i].id,
          organizationId: chosen[i].organizationId,
          status: "error",
          error: timedOut ? "dispatch_timeout" : "dispatch_failed",
        };
      });

      const succeeded = outcomes.filter((o) => o.status === "completed").length;
      const failed = outcomes.filter(
        (o) =>
          o.status === "failed" ||
          o.status === "timed_out" ||
          o.status === "error"
      ).length;
      const skipped = chosen.length - succeeded - failed;
      // A held or incomplete scan is not an empty queue, and a finished task
      // is excluded by queue selection rather than counted as a dedup attempt.
      const reason =
        chosen.length > 0
          ? undefined
          : materialiseError || queueSummary.resumeAfter
            ? "queue_scan_incomplete"
            : queueSummary.runnable > 0
              ? "runnable_work_not_selected"
              : queueSummary.waitingApproval > 0 || queueSummary.stopped > 0
                ? "no_runnable_work_held"
                : "no_due_runnable_work";

      await sql`update "SchedulerRun" set status='finished', "finishedAt"=now(),
                "claimedCount"=${chosen.length}, "succeededCount"=${succeeded},
                "failedCount"=${failed}, "skippedCount"=${skipped},
                "reclaimedCount"=${repaired.length},
                detail=${sql.json({ config: { ...config }, queue: queueSummary, reason, outcomes, repaired, materialised, materialiseError })}
                where id = ${runId}`;

      return {
        ran: true,
        schedulerRunId: runId,
        reason,
        reclaimed: repaired.length,
        attempted: chosen.length,
        succeeded,
        failed,
        skipped,
        outcomes,
      };
    } catch {
      // Driver/provider exceptions can contain SQL parameters and credentials.
      const message = "scheduler_execution_failed";
      if (runId) {
        await sql`update "SchedulerRun" set status='failed', "finishedAt"=now(), error=${message},
                  detail=${sql.json(scope)}
                  where id = ${runId}`.catch(() => undefined);
      }
      throw new Error(message);
    } finally {
      await sql`select pg_advisory_unlock(${LOCK_KEY})`.catch(() => undefined);
    }
  });
}
