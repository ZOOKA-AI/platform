import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";

import { db as queriesModuleDb } from "@/lib/db/queries";
import { agentExecution, agentIdentity } from "@/lib/db/schema";
import { commanderActiveDb } from "@/lib/db/tenant-context";

/** Same window the command center uses to call an agent "live". */
export const EXECUTOR_LIVENESS_WINDOW_MS = 10 * 60_000;

/** Resolved per call so it reads inside the caller's tenant transaction (see health.ts). */
const db = new Proxy({} as typeof queriesModuleDb, {
  get(_target, property) {
    const active = commanderActiveDb() as Record<PropertyKey, unknown> | null;
    const source =
      active ?? (queriesModuleDb as unknown as Record<PropertyKey, unknown>);
    const value = Reflect.get(source, property, source);
    return typeof value === "function" ? value.bind(source) : value;
  },
}) as typeof queriesModuleDb;

/**
 * How many executors can pick up this workspace's queue right now, from rows other processes wrote.
 *
 * An API agent sends a heartbeat (AgentIdentity.lastSeenAt), the self-hosted worker refreshes the
 * same column for the identities it serves while it is idle, and the lease heartbeat of a running
 * execution counts too. Zero means a new task would sit pending with nobody to claim it, which the
 * chat must say instead of "queued" (preview test 2026-12-12: a Python task stayed at 0 attempts).
 */
export async function liveExecutorCount(
  organizationId: string,
  now = new Date()
): Promise<number> {
  const since = new Date(now.getTime() - EXECUTOR_LIVENESS_WINDOW_MS);
  const [agents] = await db
    .select({ live: sql<number>`count(*)::int` })
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.organizationId, organizationId),
        eq(agentIdentity.status, "active"),
        gte(agentIdentity.lastSeenAt, since)
      )
    );
  const liveAgents = agents?.live ?? 0;
  if (liveAgents > 0) {
    return liveAgents;
  }
  const [leases] = await db
    .select({ live: sql<number>`count(*)::int` })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.status, "running"),
        gte(agentExecution.heartbeatAt, since)
      )
    );
  return leases?.live ?? 0;
}
