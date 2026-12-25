import "server-only";

/**
 * One structured line per run, so the outcome of the daily cycle can be verified from runtime
 * logs without reading the database. A typed projection: ids, the worker's own lifecycle status,
 * and an error *code* from a fixed allowlist. No exception text ever reaches the log, so database,
 * provider or credential details cannot leak through it.
 */
const RUN_STATUSES = new Set([
  "awaiting_approval",
  "blocked",
  "cancelled",
  "completed",
  "failed",
  "rejected",
  "succeeded",
  "timed_out",
]);
const RUN_ERROR_CODES = new Set([
  "approval_rejected",
  "approval_required",
  "cancelled_during_execution",
  "emergency_stop",
  "lease_lost",
  "no_agent_identity",
  "no_agent_with_tool",
  "retry_limit_reached",
  "stored_probe_mismatch",
  "task_has_no_tool",
  "task_not_found",
  "task_not_pending",
  "task_settled_before_report",
  "timeout",
  "tool_error",
  "tool_not_assigned",
  "tool_not_authorized",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function safeId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

export type SchedulerPhase =
  | "configuration"
  | "enqueue_evolution"
  | "dispatch_evolution"
  | "recover_evolution"
  | "dispatch_recovery"
  | "check_stuck"
  | "queue_pass";

export interface SchedulerRunLog {
  msg: "scheduler.run";
  outcome: "ok" | "error";
  evolution?: {
    organizationId: string | null;
    status: string;
    taskId: string | null;
  }[];
  recovered?: number;
  runs?: { taskId: string | null; status: string; error: string | null }[];
  platformPass?: boolean;
  /** Whether the owner-alert stuck-task query completed or failed without stopping the pass. */
  stuckCheck?: "ok" | "failed";
  /** General approval age monitoring is read-only and may not have verified coverage. */
  approvalCheck?: {
    status: "ok" | "throttled" | "logged" | "sent" | "failed" | "skipped";
    count: number | null;
  };
  /**
   * What the ordinary queue pass did, as counts only. platformPass alone said true for an empty
   * queue, a skipped task and a failed one alike, so a log could not show whether work moved.
   */
  pass?: {
    attempted: number;
    succeeded: number;
    failed: number;
    skipped: number;
    reclaimed: number;
  };
  error?: string;
  /** Fixed stage only: never provider text or task payloads. */
  phase?: SchedulerPhase;
}

/** Counts from a scheduler result, or undefined when there were none (overlap, unavailable). */
export function passCounts(result: unknown): SchedulerRunLog["pass"] {
  if (!result || typeof result !== "object") {
    return undefined;
  }
  const r = result as Record<string, unknown>;
  const n = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  if (typeof r.attempted !== "number") {
    return undefined;
  }
  return {
    attempted: n(r.attempted),
    succeeded: n(r.succeeded),
    failed: n(r.failed),
    skipped: n(r.skipped),
    reclaimed: n(r.reclaimed),
  };
}

/** Projects worker outcomes onto the log contract: unknown statuses and errors become fixed codes. */
export function projectRuns(
  runs: unknown[]
): NonNullable<SchedulerRunLog["runs"]> {
  return runs.map((run) => {
    const value = (run ?? {}) as Record<string, unknown>;
    const status =
      typeof value.status === "string" && RUN_STATUSES.has(value.status)
        ? value.status
        : "unknown";
    const error =
      value.error == null
        ? null
        : typeof value.error === "string" && RUN_ERROR_CODES.has(value.error)
          ? value.error
          : "run_failed";
    return { taskId: safeId(value.taskId), status, error };
  });
}
