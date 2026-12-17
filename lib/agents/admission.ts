import "server-only";

import { and, count, eq, gt, isNull, or, sql } from "drizzle-orm";

import { withCommanderScope } from "@/lib/agents/commander-scope";
import { db as sharedDb } from "@/lib/db/queries";
import { agentExecution } from "@/lib/db/schema";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { commanderActiveDb } from "@/lib/db/tenant-context";

/**
 * One admission rule for every path that starts a run inside this app: the chat, the restart button,
 * the command API and the scheduler.
 *
 * Counting running rows and then starting is a race: two starts for different tasks can both read
 * one running and both go ahead, so a limit of two ends with three (independent review of #584,
 * 13 Dec 2026). The decision and the claim it admits now share one short transaction that holds a
 * per-workspace advisory lock: the next admitter waits until this claim and its running execution
 * have committed, and then counts them. The tool itself runs in a later step, after the lock is gone.
 */

/** The scheduler's per-workspace limit; every in-app path obeys the same number. */
export function perWorkspaceLimit(): number {
  const value = Number(process.env.SCHEDULER_PER_ORG_LIMIT ?? 2);
  return Number.isFinite(value) && value >= 0 ? value : 2;
}

type Handle = typeof sharedDb;

function activeHandle(): Handle {
  return ((commanderActiveDb() as Handle | null) ?? sharedDb) as Handle;
}

/**
 * Whether this workspace may start one more run. Must run inside a transaction that also makes the
 * claim (see `admittedStep`): the lock it takes is released only when that transaction ends.
 */
export async function admitWorkspaceRun(
  organizationId: string,
  limit: number = perWorkspaceLimit()
): Promise<boolean> {
  const db = activeHandle();
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`zooka:agent-admission:${organizationId}`}, 0))`
  );
  const [row] = await db
    .select({ n: count() })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.status, "running"),
        // A run whose lease has lapsed is a dead worker waiting for repair, not live work: the
        // scheduler repairs those before it counts, and a crash must not hold a place until then.
        or(
          isNull(agentExecution.leaseExpiresAt),
          gt(agentExecution.leaseExpiresAt, sql`now()`)
        )
      )
    );
  return Number(row?.n ?? 0) < limit;
}

/**
 * A database step for runTask that is always one real transaction in the workspace's scope.
 *
 * Flag on, the commander scope already opens a tenant transaction. Flag off it calls the work
 * directly on the shared pool, where every statement commits by itself and an advisory lock would
 * end at once, so this opens a transaction and publishes it to the shared handle for the step.
 */
export function admittedStep(
  organizationId: string,
  userId: string | null = null
) {
  return <T>(work: () => Promise<T>): Promise<T> => {
    if (tenantScopeEnabled()) {
      return withCommanderScope(organizationId, work, userId);
    }
    // The rollout switch changes connections. It cannot remove the scope or
    // the transaction that protects the admission lock and lease recovery.
    return runInTenantPhase({ organizationId, userId }, async () => {
      const scoped = commanderActiveDb() as Handle | null;
      if (!scoped) {
        throw new Error("queue_database_scope_missing");
      }
      await scoped.execute(
        sql`select set_config('app.organization_id', ${organizationId}, true)`
      );
      return work();
    });
  };
}
