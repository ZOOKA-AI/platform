import "server-only";

import type postgres from "postgres";
import { settleInternalExecution } from "@/lib/saas/internal-execution-budget";
import {
  REALTIME_PREFERRED_MODEL,
  realtimeTokenCostMicros,
} from "./realtime-pricing";
import { hangUpRealtimeCall } from "./realtime-provider";
import { totalRealtimeProviderUsage } from "./realtime-provider-usage";
import type { RealtimeSideband } from "./realtime-sideband";

/** A read-only check of the grants required before an internal provider call. */
export async function realtimeLedgerCanTrackCalls(
  sql: postgres.Sql
): Promise<boolean> {
  const [status] = await sql<{ ready: boolean }[]>`
    SELECT
      has_table_privilege('public."InternalExecutionBudget"', 'SELECT')
      AND has_table_privilege('public."InternalExecutionBudget"', 'INSERT')
      AND NOT EXISTS (
        SELECT FROM unnest(ARRAY[
          'actualMicros', 'dispatchStartedAt', 'liveDeadlineAt', 'liveCallId', 'liveEndedAt'
        ]) AS required(column_name)
        WHERE NOT has_column_privilege('public."InternalExecutionBudget"', required.column_name, 'UPDATE')
      ) AS ready
  `;
  return status?.ready === true;
}

export function realtimeDeadlineSupervisor(sql: postgres.Sql) {
  return {
    async register(operationId: string, deadlineMs: number) {
      const [row] = await sql`
        UPDATE public."InternalExecutionBudget"
        SET "liveDeadlineAt" = to_timestamp(${deadlineMs}::double precision / 1000)
        WHERE "operationId" = ${operationId}::uuid AND "service" = 'live'
          AND "dispatchStartedAt" IS NOT NULL AND "liveDeadlineAt" IS NULL
        RETURNING "operationId"
      `;
      if (!row) {
        throw new Error("Realtime deadline could not be registered.");
      }
    },
    async attach(operationId: string, callId: string) {
      const [row] = await sql`
        UPDATE public."InternalExecutionBudget" SET "liveCallId" = ${callId}
        WHERE "operationId" = ${operationId}::uuid AND "service" = 'live'
          AND "liveDeadlineAt" IS NOT NULL AND "liveCallId" IS NULL
        RETURNING "operationId"
      `;
      if (!row) {
        throw new Error("Realtime call could not be attached to its deadline.");
      }
    },
  };
}

async function confirmRealtimeHangup(
  callId: string,
  apiKey: string,
  fetcher: typeof fetch
) {
  await hangUpRealtimeCall(callId, apiKey, (url, options) =>
    fetcher(url, { ...options, signal: AbortSignal.timeout(5000) })
  );
}

/** Run from the persistent worker. Failed confirmations remain due for another tick. */
export async function closeDueRealtimeCall(
  sql: postgres.Sql,
  apiKey: string,
  fetcher = fetch
) {
  return sql.begin(async (tx) => {
    const [call] = await tx<{ operationId: string; liveCallId: string }[]>`
      SELECT "operationId", "liveCallId" FROM public."InternalExecutionBudget"
      WHERE "service" = 'live' AND "liveCallId" IS NOT NULL AND "liveEndedAt" IS NULL
        AND "liveDeadlineAt" <= clock_timestamp()
      ORDER BY "liveDeadlineAt", "operationId"
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `;
    if (!call) {
      return false;
    }

    await confirmRealtimeHangup(call.liveCallId, apiKey, fetcher);
    await tx`
      UPDATE public."InternalExecutionBudget" SET "liveEndedAt" = clock_timestamp()
      WHERE "operationId" = ${call.operationId}::uuid
    `;
    return true;
  });
}

type ProviderCapture = Parameters<typeof totalRealtimeProviderUsage>[0];

/** Accept only complete, trusted server-side provider usage events, never browser reports. */
async function reconcileClosedRealtimeCall(
  sql: postgres.Sql,
  callId: string,
  capture: ProviderCapture
) {
  const usage = totalRealtimeProviderUsage(capture);
  if (!usage) {
    return false;
  }

  const [call] = await sql<{ operationId: string }[]>`
    SELECT "operationId" FROM public."InternalExecutionBudget"
    WHERE "service" = 'live' AND "liveCallId" = ${callId} AND "liveEndedAt" IS NOT NULL
  `;
  if (!call) {
    return false;
  }
  return settleInternalExecution(sql, {
    operationId: call.operationId,
    actualMicros: realtimeTokenCostMicros(REALTIME_PREFERRED_MODEL, usage),
  });
}

/** The process that opened the sideband can settle only a hangup it confirmed itself. */
export async function closeCapturedRealtimeCall(
  sql: postgres.Sql,
  call: { operationId: string; callId: string; sideband: RealtimeSideband },
  apiKey: string,
  fetcher = fetch
) {
  const coverage = await sql.begin(async (tx) => {
    const [tracked] = await tx<{ ended: boolean }[]>`
      SELECT "liveEndedAt" IS NOT NULL AS ended
      FROM public."InternalExecutionBudget"
      WHERE "operationId" = ${call.operationId}::uuid AND "service" = 'live'
        AND "liveCallId" = ${call.callId}
      FOR UPDATE
    `;
    if (!tracked) {
      return "missing";
    }
    if (tracked.ended) {
      return "already_ended";
    }

    await confirmRealtimeHangup(call.callId, apiKey, fetcher);
    // A clean close observed before the acknowledgement cannot prove that
    // usage capture lasted through the end of the provider call.
    const stillCapturing = call.sideband.isOpen();
    await tx`
      UPDATE public."InternalExecutionBudget" SET "liveEndedAt" = clock_timestamp()
      WHERE "operationId" = ${call.operationId}::uuid
    `;
    return stillCapturing ? "covered" : "incomplete";
  });

  if (coverage !== "covered") {
    try {
      if (coverage === "missing") {
        // The trusted server still holds the provider call ID. Stop the call,
        // but leave settlement to reconciliation when its ledger row is missing.
        await confirmRealtimeHangup(call.callId, apiKey, fetcher);
      }
      return { ended: true, settled: false };
    } finally {
      call.sideband.close();
    }
  }

  // Drain the provider's final usage outside the database transaction.
  const timer = setTimeout(() => call.sideband.close(), 5000);
  try {
    const capture = await call.sideband.result;
    if (!capture.cleanClose || capture.events.length === 0) {
      return { ended: true, settled: false };
    }

    const settled = await reconcileClosedRealtimeCall(sql, call.callId, {
      complete: true,
      events: capture.events,
    });
    return { ended: true, settled };
  } catch {
    // Hangup is already committed. Unverified cost must not release a hold.
    return { ended: true, settled: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Bound each pass so a backlog cannot starve periodic work. */
export async function drainDueRealtimeCalls(
  closeNext: () => Promise<boolean>
): Promise<number> {
  let closed = 0;
  while (closed < 4 && (await closeNext())) {
    closed++;
  }
  return closed;
}
