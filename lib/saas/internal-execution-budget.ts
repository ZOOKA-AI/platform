import "server-only";

import type postgres from "postgres";

const MONTHLY_LIMIT_MICROS = 50_000_000;
const MAX_DURATION_MS = 3_600_000;
const DISPATCH_MARGIN_MS = 30_000;
const OPERATION_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** Reserve a proven worst-case cost with a stable operation ID before any provider call. */
export async function reserveInternalExecution(
  sql: postgres.Sql,
  input: {
    operationId: string;
    service: "computer" | "live";
    reservedMicros: number;
    maxDurationMs: number;
  }
): Promise<"reserved" | "duplicate" | "limit" | "invalid" | "month_boundary"> {
  if (
    !OPERATION_ID.test(input.operationId) ||
    !Number.isSafeInteger(input.reservedMicros) ||
    input.reservedMicros < 1 ||
    input.reservedMicros > MONTHLY_LIMIT_MICROS ||
    !Number.isInteger(input.maxDurationMs) ||
    input.maxDurationMs < 1 ||
    input.maxDurationMs > MAX_DURATION_MS
  ) {
    return "invalid";
  }

  return sql.begin(async (tx) => {
    // A single lock covers the entire internal budget across products, workspaces, and instances.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('zooka:internal-execution-budget', 0))`;
    const [row] = await tx`
      WITH t AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS instant)
      SELECT date_trunc('month', instant)::date::text AS month,
        instant + (${input.maxDurationMs + DISPATCH_MARGIN_MS}::integer * interval '1 millisecond') >=
          date_trunc('month', instant) + interval '1 month' AS crosses_month
      FROM t`;

    const [existing] = await tx`SELECT 1 FROM public."InternalExecutionBudget"
      WHERE "operationId" = ${input.operationId}::uuid`;
    if (existing) {
      return "duplicate";
    }
    if (row.crosses_month) {
      return "month_boundary";
    }

    const [usage] =
      await tx`SELECT COALESCE(SUM(COALESCE("actualMicros", "reservedMicros")), 0)::text AS total
      FROM public."InternalExecutionBudget" WHERE "month" = ${row.month}::date`;
    if (
      BigInt(usage.total) + BigInt(input.reservedMicros) >
      BigInt(MONTHLY_LIMIT_MICROS)
    ) {
      return "limit";
    }
    await tx`INSERT INTO public."InternalExecutionBudget" ("operationId", "month", "service", "maxDurationMs", "reservedMicros")
      VALUES (${input.operationId}::uuid, ${row.month}::date, ${input.service}, ${input.maxDurationMs}, ${input.reservedMicros})`;
    return "reserved";
  });
}

/** Call only with authoritative cost, including billable failed runs. Keep uncertain holds reserved. */
export async function settleInternalExecution(
  sql: postgres.Sql,
  input: { operationId: string; actualMicros: number }
): Promise<boolean> {
  if (
    !OPERATION_ID.test(input.operationId) ||
    !Number.isSafeInteger(input.actualMicros) ||
    input.actualMicros < 0
  ) {
    return false;
  }

  const [row] = await sql`
    UPDATE public."InternalExecutionBudget" SET "actualMicros" = ${input.actualMicros}
    WHERE "operationId" = ${input.operationId}::uuid
      AND ${input.actualMicros} <= "reservedMicros"
      AND ("actualMicros" IS NULL OR "actualMicros" = ${input.actualMicros})
    RETURNING "operationId"`;
  return Boolean(row);
}

/** Consume provider admission once. If the result is uncertain, do not invoke the provider again. */
export async function claimInternalExecutionDispatch(
  sql: postgres.Sql,
  input: { operationId: string; service: "computer" | "live" }
): Promise<{ maxDurationMs: number; deadlineMs: number } | null> {
  if (!OPERATION_ID.test(input.operationId)) {
    return null;
  }
  const [row] = await sql`
    WITH t AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS instant)
    UPDATE public."InternalExecutionBudget" AS budget
    SET "dispatchStartedAt" = clock_timestamp()
    FROM t
    WHERE "operationId" = ${input.operationId}::uuid
      AND budget."service" = ${input.service}
      AND "actualMicros" IS NULL
      AND "dispatchStartedAt" IS NULL
      AND budget."month" = date_trunc('month', t.instant)::date
      AND t.instant + ((budget."maxDurationMs" + ${DISPATCH_MARGIN_MS}::integer) * interval '1 millisecond') <
        date_trunc('month', t.instant) + interval '1 month'
    RETURNING budget."maxDurationMs",
      floor(extract(epoch FROM (budget."dispatchStartedAt" +
        ((budget."maxDurationMs" + ${DISPATCH_MARGIN_MS}::integer) * interval '1 millisecond'))) * 1000)::text AS deadline_ms`;
  return row
    ? { maxDurationMs: row.maxDurationMs, deadlineMs: Number(row.deadline_ms) }
    : null;
}
