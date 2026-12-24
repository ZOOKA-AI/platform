import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import { db as queriesModuleDb } from "@/lib/db/queries";
import { agentExecution, agentProject, projectDocument } from "@/lib/db/schema";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import {
  dubaiDate,
  EVOLUTION_TOOL,
  evolutionTitle,
  type FailureSignal,
  type ReadinessSignal,
  renderSpec,
  scoreCandidates,
} from "@/lib/evolution/daily-cycle";
import { OPS_SKILLS, skillReadiness } from "@/lib/skills/ops-catalog";
import type { WorkerTool } from "../worker-types";
import { redact } from "../worker-types";

/**
 * Native daily evolution cycle, stages 1–3, as a worker tool.
 *
 * It runs inside the existing persistent worker (#464): leases, heartbeats, crash recovery and
 * the retry ceiling all apply unchanged. One run per workspace per Dubai date: a second dispatch
 * for the same date returns the first run's document and writes nothing. The workspace's
 * emergency stop is honoured before anything is read or written.
 *
 * Reads and the single write go through the tenant-scoped connection, so a crafted payload cannot
 * read another workspace's executions or file the document into another workspace's project.
 */

const db = new Proxy({} as typeof queriesModuleDb, {
  get(_target, property) {
    const active = commanderActiveDb() as Record<PropertyKey, unknown> | null;
    const source =
      active ?? (queriesModuleDb as unknown as Record<PropertyKey, unknown>);
    const value = Reflect.get(source, property, source);
    return typeof value === "function" ? value.bind(source) : value;
  },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOKBACK_DAYS = 7;

export const dailyEvolutionCycle: WorkerTool = {
  name: EVOLUTION_TOOL,
  readOnly: false,
  internalWrite: true,
  timeoutMs: 20_000,
  maxAttempts: 2,
  description:
    "Daily self-improvement, stages 1–3: reads this workspace's failed executions and computed skill readiness, scores at most one improvement, and files a specification with acceptance tests in the project. One run per workspace per Dubai date; no model, no network, no cost.",
  async run({ organizationId, agentId, taskId, payload, signal }) {
    const projectId =
      typeof payload.projectId === "string" ? payload.projectId.trim() : "";
    if (!UUID.test(projectId)) {
      return {
        ok: false,
        summary: "The cycle needs the project that receives its specification.",
        error: "project_required",
      };
    }
    const now = new Date();
    const date =
      typeof payload.date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(payload.date)
        ? payload.date
        : dubaiDate(now);
    if (date > dubaiDate(now)) {
      return {
        ok: false,
        summary: "A cycle cannot be run for a future date.",
        error: "future_date",
      };
    }

    // Emergency stop first: a stopped workspace reads and writes nothing.
    if (await isEmergencyStopped(organizationId)) {
      return {
        ok: false,
        summary:
          "The workspace emergency stop is on; the evolution cycle did not run.",
        error: "emergency_stop",
      };
    }

    const [project] = await db
      .select({ id: agentProject.id, name: agentProject.name })
      .from(agentProject)
      .where(
        and(
          eq(agentProject.id, projectId),
          eq(agentProject.organizationId, organizationId)
        )
      )
      .limit(1);
    if (!project) {
      return {
        ok: false,
        summary: "That project does not belong to this workspace.",
        error: "unknown_project",
      };
    }

    const title = evolutionTitle(date);
    const [existing] = await db
      .select({ id: projectDocument.id, bytes: projectDocument.bytes })
      .from(projectDocument)
      .where(
        and(
          eq(projectDocument.organizationId, organizationId),
          eq(projectDocument.title, title)
        )
      )
      .limit(1);
    if (existing) {
      return {
        ok: true,
        summary: `The ${date} cycle already ran; its specification is document ${existing.id}. Nothing was written again.`,
        evidence: {
          date,
          documentId: existing.id,
          duplicate: true,
          costUsd: 0,
        },
      };
    }
    if (signal.aborted) {
      return {
        ok: false,
        summary: "The run was cancelled before it collected anything.",
        error: "aborted",
      };
    }

    // Stage 1: collect this workspace's own evidence.
    const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
    const rows = await db
      .select({
        tool: agentExecution.tool,
        error: sql<string>`left(coalesce(${agentExecution.error}, 'unknown'), 80)`,
        occurrences: sql<number>`count(*)`.mapWith(Number),
        lastSeen: sql<Date>`max(${agentExecution.startedAt})`.mapWith(
          (value: string | Date) => new Date(value)
        ),
        sampleTaskIds: sql<
          string[]
        >`(array_agg(${agentExecution.taskId}::text order by ${agentExecution.startedAt} desc))[1:3]`,
      })
      .from(agentExecution)
      .where(
        and(
          eq(agentExecution.organizationId, organizationId),
          inArray(agentExecution.status, ["failed", "timed_out"]),
          gte(agentExecution.startedAt, since)
        )
      )
      .groupBy(
        agentExecution.tool,
        sql`left(coalesce(${agentExecution.error}, 'unknown'), 80)`
      )
      .limit(50);
    const failures: FailureSignal[] = rows
      .filter((row) => row.tool !== EVOLUTION_TOOL)
      .map((row) => ({
        ...row,
        error: redact(row.error),
        sampleTaskIds: row.sampleTaskIds ?? [],
      }));

    const { WORKER_TOOLS } = await import("../worker");
    const registered = new Set(Object.keys(WORKER_TOOLS));
    const readiness: ReadinessSignal[] = OPS_SKILLS.flatMap((skill) => {
      const state = skillReadiness(skill, registered, null);
      return state.status === "NOT_READY"
        ? [
            {
              skill: skill.id,
              reason: `missing tools: ${state.missingTools.join(", ")}`,
            },
          ]
        : [];
    });

    // Stages 2–3: score and specify.
    const candidates = scoreCandidates(failures, readiness, now);
    const chosen = candidates[0] ?? null;
    const body = renderSpec({
      date,
      candidate: chosen,
      considered: failures.length + readiness.length,
      agentId,
      taskId,
    });

    const [row] = await db
      .insert(projectDocument)
      .values({
        organizationId,
        projectId: project.id,
        taskId: taskId ?? null,
        title,
        format: "markdown",
        body,
        bytes: body.length,
        createdBy: agentId.slice(0, 64),
      })
      .returning({ id: projectDocument.id, bytes: projectDocument.bytes });

    return {
      ok: true,
      summary: chosen
        ? `Evolution ${date}: selected "${chosen.title}" (score ${chosen.score}) from ${candidates.length} candidate(s); spec ${row.id}.`
        : `Evolution ${date}: no candidate reached the floor; recorded as document ${row.id}.`,
      evidence: {
        date,
        documentId: row.id,
        bytes: row.bytes,
        considered: failures.length + readiness.length,
        selected: chosen ? { key: chosen.key, score: chosen.score } : null,
        stages: {
          collect: "done",
          score: "done",
          specify: "done",
          implement: "NOT_READY",
          release: "NOT_READY",
        },
        costUsd: 0,
      },
    };
  },
};
