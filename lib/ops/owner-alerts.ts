import { and, count, eq, lt } from "drizzle-orm";
import { adminDb } from "@/lib/db/queries";
import { agentTask } from "@/lib/db/schema";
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
}
