import "server-only";
import { reminderMode } from "@/lib/db/approval-reminder.mjs";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { alertWebhookHeaders } from "@/lib/db/write-incident";

export function verifiedReminderRelay() {
  const endpoint = new URL(process.env.ALERT_WEBHOOK_URL ?? "");
  const localFixture =
    !process.env.VERCEL_ENV &&
    endpoint.protocol === "http:" &&
    ["127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const headers = alertWebhookHeaders();
  const auth = process.env.ALERT_WEBHOOK_AUTH_HEADER?.trim();
  if (
    (endpoint.protocol !== "https:" && !localFixture) ||
    endpoint.username ||
    endpoint.password ||
    process.env.APPROVAL_REMINDER_RELAY_IDEMPOTENT !== "on" ||
    !auth ||
    !Object.hasOwn(headers, auth) ||
    [
      "cache-control",
      "content-type",
      "idempotency-key",
      "x-zooka-durably-accepted",
      "x-zooka-final-non-delivery",
    ].includes(auth.toLowerCase())
  ) {
    throw new Error("approval_reminder_relay_unverified");
  }

  return { endpoint, headers };
}

// An operator-only journal lookup. HEAD must be read-only on the same relay
// as POST. A missing entry or an uncommitted negative is never final evidence.
export async function verifiedUndeliveredReceipt(key: string): Promise<string> {
  if (
    reminderMode() !== "v2" ||
    !tenantScopeEnabled() ||
    !/^approval-24h-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      key
    )
  ) {
    throw new Error("invalid_approval_reconciliation");
  }
  const { endpoint, headers } = verifiedReminderRelay();
  const result = await fetch(endpoint.href, {
    method: "HEAD",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(2000),
    headers: {
      ...headers,
      "Idempotency-Key": key,
      "Cache-Control": "no-store",
    },
  });
  if (
    result.status !== 200 ||
    result.headers.get("X-Zooka-Final-Non-Delivery") !== key ||
    result.headers.has("X-Zooka-Durably-Accepted")
  ) {
    throw new Error("approval_reminder_non_delivery_unverified");
  }
  return key.slice("approval-24h-".length);
}
