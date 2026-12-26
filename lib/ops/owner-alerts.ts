import { and, count, eq, lt } from "drizzle-orm";
import { reminderMode } from "@/lib/db/approval-reminder.mjs";
import { adminDb } from "@/lib/db/queries";
import { agentTask } from "@/lib/db/schema";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { alertWebhookHeaders } from "@/lib/db/write-incident";
import {
  APPROVAL_AGE_EVENT,
  approvalReminderReceipts,
  claimApprovalAlert,
  countOverdueApprovals,
} from "@/lib/ops/approval-alert-store";
import { verifiedReminderRelay } from "@/lib/ops/approval-reminder-relay";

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
  return deliverOwnerAlert(process.env.ALERT_WEBHOOK_URL, key, event, text);
}

async function deliverOwnerAlert(
  url: string | undefined,
  key: string,
  event: Record<string, unknown>,
  text: string,
  headers = alertWebhookHeaders(),
  durableKey?: string
): Promise<"sent" | "logged" | "failed"> {
  console.error(String(event.event ?? key), event);
  if (!url) {
    return "logged";
  }
  try {
    const result = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...event, text }),
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (!result.ok) {
      console.error("Owner alert rejected", { status: result.status });
      return "failed";
    }
    if (
      durableKey &&
      (result.headers.get("X-Zooka-Durably-Accepted") !== durableKey ||
        result.headers.has("X-Zooka-Final-Non-Delivery"))
    ) {
      console.error("approval_reminder_acceptance_unverified");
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
  status:
    | "incomplete"
    | "ok"
    | "throttled"
    | "logged"
    | "sent"
    | "failed"
    | "skipped";
  count: number | null;
  failed?: boolean;
}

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
    if (!tenantScopeEnabled()) {
      console.error("agent_approval_age_check_unverified_scope");
      return { status: "failed", count: null };
    }
    const stale = await countOverdueApprovals(cutoff);
    if (stale === null) {
      console.error("agent_approval_age_check_unverified_scope");
      return { status: "failed", count: null };
    }
    if (!Number.isSafeInteger(stale) || stale < 0) {
      throw new Error("invalid_approval_count");
    }
    if (reminderMode() === "v2") {
      return await sendApprovalReminders(stale);
    }
    if (stale === 0) {
      return { status: "ok", count: 0 };
    }
    const url = process.env.ALERT_WEBHOOK_URL;
    if (url && !(await claimApprovalAlert())) {
      return { status: "throttled", count: stale };
    }
    const status = await deliverOwnerAlert(
      url,
      APPROVAL_AGE_EVENT,
      {
        event: APPROVAL_AGE_EVENT,
        count: stale,
        thresholdHours: 24,
      },
      `ZOOKA: ${stale} approval request(s) have been pending for at least 24 hours. They remain blocked; review them explicitly.`
    );
    return { status, count: stale };
  } catch {
    // Driver error details can contain SQL, data or credentials.
    console.error("agent_approval_age_check_failed");
    return { status: "failed", count: null };
  }
}

// At most 32 deliveries per pass, with up to eight concurrent requests.
async function sendApprovalReminders(
  stale: number
): Promise<StaleApprovalCheck> {
  const { endpoint, headers } = verifiedReminderRelay();
  let failed = false;
  let sent = false;
  for (let batchNumber = 0; batchNumber < 4; batchNumber++) {
    const { receipts, more } = await approvalReminderReceipts(null);
    const results = await Promise.all(
      receipts.map(async (receipt) => {
        const key = `approval-24h-${receipt}`;
        const result = await deliverOwnerAlert(
          endpoint.href,
          APPROVAL_AGE_EVENT,
          { event: APPROVAL_AGE_EVENT, count: 1, thresholdHours: 24 },
          "ZOOKA: An approval was pending for at least 24 hours at the last check. Review it in the workspace.",
          { ...headers, "Idempotency-Key": key },
          key
        );
        return result === "sent" ? receipt : null;
      })
    );
    const accepted = results.filter(
      (receipt): receipt is string => receipt !== null
    );
    if (accepted.length) {
      await approvalReminderReceipts(accepted);
      sent = true;
    }
    failed ||= accepted.length !== receipts.length;
    if (!more) {
      const status = failed
        ? "failed"
        : sent
          ? "sent"
          : stale
            ? "throttled"
            : "ok";
      return { status, count: stale };
    }
  }
  return { status: "incomplete", count: stale, failed };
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
