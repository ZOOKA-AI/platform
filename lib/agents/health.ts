import "server-only";

import { and, eq, gte, lt, ne, sql } from "drizzle-orm";
import { adminDb, db as queriesModuleDb } from "@/lib/db/queries";
import { agentExecution, agentTask, schedulerRun } from "@/lib/db/schema";
import { commanderActiveDb } from "@/lib/db/tenant-context";

/**
 * Execution health, read from the database rather than reported by the worker.
 *
 * The worker cannot be trusted to announce that it is unwell: a process that has
 * died sends nothing, which is exactly the failure that matters most. So every
 * signal here is derived from rows somebody else wrote, and a missing row is
 * itself a signal. Nothing in this module sends an alert by itself; it only
 * states, in one verdict, what the evidence supports.
 */

export type SignalStatus = "ok" | "warn" | "critical" | "unknown";

export interface HealthSignal {
  name: string;
  status: SignalStatus;
  detail: string;
}

export interface ExecutionHealth {
  verdict: SignalStatus;
  generatedAt: string;
  signals: HealthSignal[];
  counts: {
    pending: number;
    running: number;
    failedLastHour: number;
    stuckLeases: number;
    approvalsWaiting: number;
  };
}

const MINUTE = 60_000;
const PENDING_WARN_MS = 30 * MINUTE;
const PENDING_CRITICAL_MS = 2 * 60 * MINUTE;
const SCHEDULER_STALE_MS = 90 * MINUTE;
const FAILURE_BURST = 5;

/**
 * Resolved per call, exactly like the command center: inside a tenant transaction
 * this is that transaction, and outside one it is the shared connection. Reading
 * lazily matters for the same reason there, and binding to the source matters
 * more: a transaction method called through the proxy loses its session.
 */
const db = new Proxy({} as typeof queriesModuleDb, {
  get(_target, property) {
    const active = commanderActiveDb() as Record<PropertyKey, unknown> | null;
    const source =
      active ?? (queriesModuleDb as unknown as Record<PropertyKey, unknown>);
    const value = Reflect.get(source, property, source);
    return typeof value === "function" ? value.bind(source) : value;
  },
}) as typeof queriesModuleDb;

const rank: Record<SignalStatus, number> = {
  unknown: 0,
  ok: 1,
  warn: 2,
  critical: 3,
};

function worst(signals: HealthSignal[]): SignalStatus {
  return signals.reduce<SignalStatus>(
    (acc, signal) => (rank[signal.status] > rank[acc] ? signal.status : acc),
    "ok"
  );
}

function minutes(ms: number): string {
  if (ms < MINUTE) {
    return `${Math.round(ms / 1000)}s`;
  }
  if (ms < 60 * MINUTE) {
    return `${Math.round(ms / MINUTE)}m`;
  }
  return `${Math.round(ms / (60 * MINUTE))}h`;
}

// Vercel calls the production route at 02:00 UTC (vercel.json). Allow
// ten minutes for invocation and the five-minute handler, then require a
// completed pass since the due slot. A late pass never shifts tomorrow's slot.
const DAILY_GRACE_MS = 10 * MINUTE;

function latestDueSlot(now: Date) {
  const slot = new Date(now);
  slot.setUTCHours(2, 0, 0, 0);
  if (now.getTime() < slot.getTime() + DAILY_GRACE_MS) {
    slot.setUTCDate(slot.getUTCDate() - 1);
  }
  return slot;
}

async function schedulerSignal(now: Date): Promise<HealthSignal> {
  // Read only global outcomes via the bootstrap connection (0052). An owner
  // running a single queue cannot refresh health or disclose errors to others.
  // INSERT grants allow status only. Until the terminal UPDATE supplies
  // scope, even an abandoned "running" row has unknown ownership. It cannot
  // reset the deadline or override the last known global outcome.
  const production = process.env.VERCEL_ENV === "production";
  const daily = production && Boolean(process.env.CRON_SECRET);
  const [pass] = await adminDb()
    .select({
      startedAt: schedulerRun.startedAt,
      status: schedulerRun.status,
      scheduleError: sql<boolean>`${schedulerRun.detail}->>'materialiseError' is not null`,
    })
    .from(schedulerRun)
    .where(
      and(
        sql`${schedulerRun.detail}->'config'->>'organizationId' is null`,
        ne(schedulerRun.status, "running")
      )
    )
    .orderBy(sql`${schedulerRun.startedAt} desc, ${schedulerRun.id} desc`)
    .limit(1);
  const name = "scheduler";
  if (!pass) {
    return {
      name,
      status: production ? "critical" : "warn",
      detail: "no scheduler pass has been recorded for the global queue",
    };
  }
  const startedAt = new Date(pass.startedAt);
  const age = now.getTime() - startedAt.getTime();
  if (pass.status === "failed" || pass.scheduleError) {
    return {
      name,
      status: "critical",
      detail: `last pass failed or incomplete ${minutes(age)} ago`,
    };
  }
  const stale = daily
    ? startedAt < latestDueSlot(now)
    : age >= SCHEDULER_STALE_MS;
  const completed = pass.status === "finished" || pass.status === "succeeded";
  return {
    name,
    status: stale || age < 0 ? "critical" : completed ? "ok" : "warn",
    detail: `last pass ${minutes(age)} ago (${pass.status})`,
  };
}

/**
 * @param organizationId the workspace whose work is being judged. Reads are
 *   confined to it by the caller's tenant scope, so a health check in one
 *   workspace can never see, or be confused by, another's queue.
 */
export async function workspaceExecutionHealth(
  organizationId: string
): Promise<ExecutionHealth> {
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * MINUTE);
  const signals: HealthSignal[] = [];

  const [queue] = await db
    .select({
      pending: sql<number>`count(*) filter (where ${agentTask.status} = 'pending')::int`,
      running: sql<number>`count(*) filter (where ${agentTask.status} = 'running')::int`,
      oldestPending: sql<Date | null>`min(${agentTask.createdAt}) filter (where ${agentTask.status} = 'pending')`,
      approvals: sql<number>`count(*) filter (where ${agentTask.status} = 'awaiting_approval')::int`,
    })
    .from(agentTask)
    .where(eq(agentTask.organizationId, organizationId));

  const pending = queue?.pending ?? 0;
  const running = queue?.running ?? 0;
  const approvalsWaiting = queue?.approvals ?? 0;

  if (pending === 0) {
    signals.push({ name: "queue", status: "ok", detail: "nothing is waiting" });
  } else if (queue?.oldestPending) {
    const age = now.getTime() - new Date(queue.oldestPending).getTime();
    const status: SignalStatus =
      age >= PENDING_CRITICAL_MS
        ? "critical"
        : age >= PENDING_WARN_MS
          ? "warn"
          : "ok";
    signals.push({
      name: "queue",
      status,
      detail: `${pending} waiting, oldest ${minutes(age)}`,
    });
  } else {
    signals.push({
      name: "queue",
      status: "warn",
      detail: `${pending} waiting, age unknown`,
    });
  }

  const [leases] = await db
    .select({
      stuck: sql<number>`count(*)::int`,
    })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.status, "running"),
        lt(agentExecution.leaseExpiresAt, now)
      )
    );
  const stuckLeases = leases?.stuck ?? 0;
  signals.push(
    stuckLeases === 0
      ? {
          name: "leases",
          status: "ok",
          detail: "no execution is holding an expired lease",
        }
      : {
          name: "leases",
          // A lease past its expiry means the worker stopped heartbeating. Until
          // recovery runs, the task is neither finished nor available.
          status: "critical",
          detail: `${stuckLeases} execution(s) expired without a heartbeat`,
        }
  );

  const [failures] = await db
    .select({ failed: sql<number>`count(*)::int` })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.status, "failed"),
        gte(agentExecution.startedAt, hourAgo)
      )
    );
  const failedLastHour = failures?.failed ?? 0;
  signals.push(
    failedLastHour === 0
      ? {
          name: "failures",
          status: "ok",
          detail: "no failed execution in the last hour",
        }
      : {
          name: "failures",
          status: failedLastHour >= FAILURE_BURST ? "critical" : "warn",
          detail: `${failedLastHour} failed in the last hour`,
        }
  );

  signals.push(await schedulerSignal(now));

  if (approvalsWaiting > 0) {
    signals.push({
      name: "approvals",
      status: "warn",
      detail: `${approvalsWaiting} task(s) are waiting for a human decision`,
    });
  }

  return {
    verdict: worst(signals),
    generatedAt: now.toISOString(),
    signals,
    counts: { pending, running, failedLastHour, stuckLeases, approvalsWaiting },
  };
}
