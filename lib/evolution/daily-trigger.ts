import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { createTask } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import { db as queriesModuleDb } from "@/lib/db/queries";
import { agentTask } from "@/lib/db/schema";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import {
  dubaiDate,
  EVOLUTION_TOOL,
  evolutionTaskTitle,
  evolutionWorkspaces,
} from "@/lib/evolution/daily-cycle";
import { ensureEvolutionProject } from "@/lib/evolution/project";

export {
  evolutionTaskTitle,
  evolutionWorkspaces,
} from "@/lib/evolution/daily-cycle";

export interface EnqueueOutcome {
  organizationId: string;
  status:
    | "queued"
    | "pending_recovery"
    | "already_queued"
    | "stopped"
    | "error";
  taskId?: string;
  error?: string;
}

const SCHEDULER_CREATOR = "zooka-scheduler";
const DAY_MS = 86_400_000;

async function findScheduledEvolutionTask(
  organizationId: string,
  date: string
) {
  const db =
    (commanderActiveDb() as typeof queriesModuleDb | null) ?? queriesModuleDb;
  const [task] = await db
    .select({ id: agentTask.id, status: agentTask.status })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        eq(agentTask.title, evolutionTaskTitle(date)),
        eq(agentTask.createdBy, SCHEDULER_CREATOR),
        sql`${agentTask.payload}->>'tool' = ${EVOLUTION_TOOL}`,
        sql`${agentTask.payload}->>'date' = ${date}`,
        sql`${agentTask.payload}->>'projectId' = ${agentTask.projectId}::text`
      )
    )
    // If old invocations created duplicates, keep a task that already left the queue.
    .orderBy(
      sql`${agentTask.status} = 'pending'`,
      agentTask.createdAt,
      agentTask.id
    )
    .limit(1);
  return task ?? null;
}

/**
 * Queues today's evolution task for each enrolled workspace, at most once per Dubai date.
 * A later scheduler tick can dispatch the same pending task after an interrupted invocation.
 * A stopped workspace is skipped.
 */
export async function enqueueDailyEvolution(
  organizations = evolutionWorkspaces(),
  now: Date = new Date()
): Promise<EnqueueOutcome[]> {
  const date = dubaiDate(now);
  const title = evolutionTaskTitle(date);
  const outcomes: EnqueueOutcome[] = [];

  for (const organizationId of organizations) {
    try {
      const enqueue = async (): Promise<EnqueueOutcome> => {
        const db = commanderActiveDb() as typeof queriesModuleDb;
        await db.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`evolution:${organizationId}:${date}`}, 0))`
        );
        if (await isEmergencyStopped(organizationId)) {
          return { organizationId, status: "stopped" };
        }
        const existing = await findScheduledEvolutionTask(organizationId, date);
        if (existing) {
          return {
            organizationId,
            status:
              existing.status === "pending"
                ? "pending_recovery"
                : "already_queued",
            taskId: existing.id,
          };
        }
        const projectId = await ensureEvolutionProject(organizationId);
        const task = await createTask({
          organizationId,
          title,
          instruction:
            "Run the native daily evolution cycle (collect, score, specify) for this workspace.",
          createdBy: SCHEDULER_CREATOR,
          projectId,
          payload: { tool: EVOLUTION_TOOL, projectId, date },
        });
        return { organizationId, status: "queued", taskId: task.id };
      };

      const outcome = await withCommanderScope(organizationId, () =>
        commanderActiveDb()
          ? enqueue()
          : queriesModuleDb.transaction((tx) => runWithCommanderDb(tx, enqueue))
      );
      outcomes.push(outcome);
    } catch (error) {
      outcomes.push({
        organizationId,
        status: "error",
        error: error instanceof Error ? error.message.slice(0, 120) : "error",
      });
    }
  }
  return outcomes;
}

/** Finds existing work from the immediately preceding Dubai day, after today's dispatch. */
export async function findPreviousPendingEvolution(
  organizations: string[],
  now: Date,
  limit: number
): Promise<EnqueueOutcome[]> {
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    return [];
  }

  const date = dubaiDate(new Date(now.getTime() - DAY_MS));
  const outcomes: EnqueueOutcome[] = [];
  let pending = 0;
  for (const organizationId of organizations) {
    try {
      const taskId = await withCommanderScope(organizationId, async () => {
        if (await isEmergencyStopped(organizationId)) {
          return null;
        }
        const existing = await findScheduledEvolutionTask(organizationId, date);
        return existing?.status === "pending" ? existing.id : null;
      });
      if (taskId) {
        outcomes.push({ organizationId, status: "pending_recovery", taskId });
        pending += 1;
        if (pending >= limit) {
          break;
        }
      }
    } catch (error) {
      outcomes.push({
        organizationId,
        status: "error",
        error: error instanceof Error ? error.message.slice(0, 120) : "error",
      });
    }
  }
  return outcomes;
}
