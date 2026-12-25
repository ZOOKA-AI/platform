import { and, count, eq, lt, lte, sql } from "drizzle-orm";
import { adminDb } from "@/lib/db/queries";
import { agentApproval, agentTask } from "@/lib/db/schema";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { alertWebhookHeaders } from "@/lib/db/write-incident";

/**
 * Owner alerts for the two failures that stopped the agent silently on 2026-12-12: execution
 * tasks left pending with nobody to run them, and a model failing most of its requests. Each
 * alert goes to ALERT_WEBHOOK_URL (the n8n owner-alert ingress) at most once per throttle window
 * per server instance, and is always logged, so it is visible even before the webhook is set.
 */
const lastSent = new Map<string, number>();

export async function sendOwnerAlert(
  key: string,
  event: Record<string, unknown>,
  text: string,
  throttleMs = 30 * 60_000,
  now = Date.now()
): Promise<"sent" | "throttled" | "logged" | "failed"> {
  const previous = lastSent.get(key);
  if (previous !== undefined && now - previous < throttleMs) {
    return "throttled";
  }
  lastSent.set(key, now);
  console.error(String(event.event ?? key), event);
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) {
    return "logged";
  }
  try {
    const result = await fetch(url, {
      method: "POST",
      headers: alertWebhookHeaders(),
      body: JSON.stringify({ ...event, text }),
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (!result.ok) {
      console.error("Owner alert rejected", { status: result.status });
      return "failed";
    }
    return "sent";
  } catch {
    console.error("Owner alert could not be delivered");
    return "failed";
  }
}

export const STUCK_TASK_AFTER_MS = 10 * 60_000;

/** Alerts when execution tasks have waited more than ten minutes without being claimed. */
let lastStuckCheck = 0;
export async function checkStuckTasks(
  now = new Date(),
  minIntervalMs = 5 * 60_000
): Promise<number | null> {
  if (now.getTime() - lastStuckCheck < minIntervalMs) {
    return null;
  }
  lastStuckCheck = now.getTime();
  const cutoff = new Date(now.getTime() - STUCK_TASK_AFTER_MS);
  const [row] = await adminDb()
    .select({ value: count() })
    .from(agentTask)
    .where(
      and(eq(agentTask.status, "pending"), lt(agentTask.createdAt, cutoff))
    );
  const stuck = Number(row?.value ?? 0);
  if (stuck > 0) {
    await sendOwnerAlert(
      "stuck_tasks",
      {
        event: "agent_tasks_pending_too_long",
        count: stuck,
        olderThanMinutes: 10,
      },
      `ZOOKA: ${stuck} execution task(s) have been pending for more than 10 minutes. Is the worker running?`
    );
  }
  return stuck;
}

/**
 * General Commander approvals are durable human decisions, not expiring
 * bearer tokens. They remain pending (and block execution) until explicitly
 * decided. Twenty-four hours is the monitoring threshold, not permission to
 * approve, reject, expire, renew or replay a task. See the approval runbook.
 */
export const STALE_APPROVAL_AFTER_MS = 24 * 60 * 60_000;

export interface StaleApprovalCheck {
  status: "ok" | "throttled" | "logged" | "sent" | "failed" | "skipped";
  count: number | null;
}

// A superseded pending row is not the effective request for its task. Match
// claimTask's newest-first ordering and include standalone approvals separately.
// No task payload, text, identifier or tenant information crosses the alert.
const effectiveApprovalPending = sql<boolean>`
  (${agentApproval.taskId} is null or not exists (
    select 1 from public."AgentApproval" newer
     where newer."organizationId" = ${agentApproval.organizationId}
       and newer."taskId" = ${agentApproval.taskId}
       and (newer."createdAt", newer.id) >
           (${agentApproval.createdAt}, ${agentApproval.id})
  ))`;

let lastApprovalCheck: number | null = null;

export async function checkStaleApprovals(
  now = new Date(),
  minIntervalMs = 5 * 60_000
): Promise<StaleApprovalCheck> {
  if (
    lastApprovalCheck !== null &&
    now.getTime() - lastApprovalCheck < minIntervalMs
  ) {
    return { status: "skipped", count: null };
  }
  lastApprovalCheck = now.getTime();
  try {
    const cutoff = new Date(now.getTime() - STALE_APPROVAL_AFTER_MS);
    // Do not mistake a zero-row tenant-scoped view for platform-wide health.
    // The existing hosted reporting role is SELECT-only for this table, with
    // an explicit RLS policy. No role or grant is created here.
    // adminDb would fall back to the shared connection with enforcement off.
    // Do not perform even the reporting query through that fallback.
    if (!tenantScopeEnabled()) {
      console.error("agent_approval_age_check_unverified_scope");
      return { status: "failed", count: null };
    }
    const reporting = sql<boolean>`
        current_user = 'zooka_service'
        and row_security_active('public."AgentApproval"'::regclass)
        and exists (
          select 1 from pg_policies
          where schemaname = 'public' and tablename = 'AgentApproval'
            and policyname = 'service_server_select' and cmd = 'SELECT'
            and permissive = 'PERMISSIVE'
            and 'zooka_service'::name = any(roles) and qual = 'true'
        )
        and not exists (
          select 1 from pg_policies
          where schemaname = 'public' and tablename = 'AgentApproval'
            and permissive = 'RESTRICTIVE'
        )
        and not has_any_column_privilege(current_user, 'public."AgentApproval"', 'INSERT')
        and not has_any_column_privilege(current_user, 'public."AgentApproval"', 'UPDATE')
        and not has_table_privilege(current_user, 'public."AgentApproval"', 'DELETE')
        and not has_table_privilege(current_user, 'public."AgentApproval"', 'TRUNCATE')
      `;
    const [row] = await adminDb()
      .select({ value: count(), reporting })
      .from(agentApproval)
      .where(
        and(
          eq(agentApproval.status, "pending"),
          lte(agentApproval.createdAt, cutoff),
          effectiveApprovalPending
        )
      );
    if (row?.reporting !== true) {
      console.error("agent_approval_age_check_unverified_scope");
      return { status: "failed", count: null };
    }
    const stale = Number(row.value);
    if (!Number.isSafeInteger(stale) || stale < 0) {
      throw new Error("invalid_approval_count");
    }
    if (stale === 0) {
      return { status: "ok", count: 0 };
    }
    const status = await sendOwnerAlert(
      "stale_approvals",
      {
        event: "agent_approvals_pending_24h",
        count: stale,
        thresholdHours: 24,
      },
      `ZOOKA: ${stale} approval request(s) have been pending for at least 24 hours. They remain blocked; review them explicitly.`,
      30 * 60_000,
      now.getTime()
    );
    return { status, count: stale };
  } catch {
    // Driver error details can contain SQL, data or credentials.
    console.error("agent_approval_age_check_failed");
    return { status: "failed", count: null };
  }
}

/** Model request outcomes in the last hour, per server instance. */
const outcomes: { at: number; model: string; ok: boolean }[] = [];
const HOUR_MS = 60 * 60_000;
export const MODEL_FAILURE_MIN_COUNT = 5;
export const MODEL_FAILURE_RATE = 0.3;

export function recordModelOutcome(
  model: string,
  ok: boolean,
  now = Date.now()
) {
  outcomes.push({ at: now, model, ok });
  while (outcomes.length > 0 && now - (outcomes[0]?.at ?? now) > HOUR_MS) {
    outcomes.shift();
  }
  if (ok) {
    return;
  }
  const recent = outcomes.filter((entry) => entry.model === model);
  const failures = recent.filter((entry) => !entry.ok).length;
  if (
    failures >= MODEL_FAILURE_MIN_COUNT &&
    failures / recent.length >= MODEL_FAILURE_RATE
  ) {
    sendOwnerAlert(
      `model_failures:${model}`,
      {
        event: "model_failure_rate_high",
        model,
        failures,
        requests: recent.length,
        windowMinutes: 60,
      },
      `ZOOKA: ${model} failed ${failures} of its last ${recent.length} requests this hour.`,
      HOUR_MS,
      now
    );
  }
}

export function resetOwnerAlertsForTest() {
  lastSent.clear();
  outcomes.length = 0;
  lastStuckCheck = 0;
  lastApprovalCheck = null;
}
