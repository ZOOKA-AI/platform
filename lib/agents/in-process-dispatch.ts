import "server-only";

import { and, count, eq } from "drizzle-orm";
import { after } from "next/server";

import { firstAgentIdentityWithTool } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { db as sharedDb } from "@/lib/db/queries";
import { agentExecution } from "@/lib/db/schema";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { runOwnedTask, taskStatusAfterRun } from "@/lib/agents/run-owned-task";
import { WORKER_TOOLS } from "@/lib/agents/worker";

/**
 * Chat-created work that the app itself can run, started right away.
 *
 * A task created from the chat used to wait for an external worker or the next scheduler pass,
 * and the hosted cron runs once a day: the owner's test on 13 Dec 2026 saw tasks sit pending for
 * days. When the task names a tool this app runs itself and an active agent of the workspace is
 * allowed that tool, the run starts as soon as the reply is sent, through the same tenant-scoped
 * path the restart button and the command API use (runOwnedTask): claim, lease, emergency stop,
 * tool policy and approval gate all apply unchanged. Anything else is still refused honestly.
 */

/** The tool the task declares, or the first one its own words name. Never a guess. */
export function namedWorkerTool(
  title: string,
  instruction: string,
  payload: Record<string, unknown> | null | undefined
): string | null {
  const declared = payload && typeof payload.tool === "string" ? payload.tool : null;
  if (declared) return WORKER_TOOLS[declared] ? declared : null;
  const text = `${title}\n${instruction}`;
  let best: { name: string; at: number } | null = null;
  for (const name of Object.keys(WORKER_TOOLS)) {
    const at = text.indexOf(name);
    if (at >= 0 && (best === null || at < best.at)) best = { name, at };
  }
  return best?.name ?? null;
}

/** Must run inside the workspace's commander scope. */
export async function canRunInProcess(organizationId: string, tool: string): Promise<boolean> {
  return Boolean(await firstAgentIdentityWithTool(organizationId, tool));
}

/** The scheduler's per-workspace limit; the chat path obeys the same number. */
export function perWorkspaceLimit(): number {
  const value = Number(process.env.SCHEDULER_PER_ORG_LIMIT ?? 2);
  return Number.isFinite(value) && value >= 0 ? value : 2;
}

/**
 * Whether this workspace is below its limit of running tasks. Must run inside its commander scope.
 *
 * The chat path used to start a run whatever was already running, so several chat tasks plus the
 * scheduler's own could exceed the limit the scheduler keeps. Both paths now count the same rows:
 * every run, from either path, is an AgentExecution in status running.
 */
export async function workspaceHasRoom(organizationId: string): Promise<boolean> {
  const db = (commanderActiveDb() as typeof sharedDb | null) ?? sharedDb;
  const [row] = await db
    .select({ n: count() })
    .from(agentExecution)
    .where(and(eq(agentExecution.organizationId, organizationId), eq(agentExecution.status, "running")));
  return Number(row?.n ?? 0) < perWorkspaceLimit();
}

/**
 * Runs the task once the response has been sent, if the workspace has room; a failure is recorded
 * on the task, never thrown. A workspace at its limit keeps the task pending for the scheduler,
 * which applies the same limit.
 */
export function startInBackground(organizationId: string, taskId: string, userId: string | null) {
  const work = async () => {
    let room = false;
    try {
      room = await withCommanderScope(organizationId, () => workspaceHasRoom(organizationId), userId);
    } catch {
      room = false;
    }
    if (!room) return;
    let ranNow: unknown;
    try {
      ranNow = await runOwnedTask(organizationId, taskId, userId);
    } catch {
      ranNow = { ok: false, error: "run_unavailable" };
    }
    await taskStatusAfterRun(organizationId, taskId, ranNow).catch(() => null);
  };
  try {
    after(work);
  } catch {
    // Outside a request (a script or a test) there is no after(): run it now, still detached.
    void work();
  }
}
