import { pgError } from "./errors";

let lastAlertAt = 0;

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Headers for the owner-alert webhook. The n8n ingress uses headerAuth, so the request must carry
 * the configured header; without it n8n answers 403 and nothing reaches the owner. Name and value
 * come from the environment (ALERT_WEBHOOK_AUTH_HEADER / ALERT_WEBHOOK_AUTH_VALUE) and are never
 * logged. An invalid or half-configured pair sends no auth header rather than a malformed one.
 */
export function alertWebhookHeaders(
  env: Record<string, string | undefined> = process.env
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const name = env.ALERT_WEBHOOK_AUTH_HEADER?.trim();
  const value = env.ALERT_WEBHOOK_AUTH_VALUE?.trim();
  if (name && value && HEADER_NAME.test(name) && !/[\r\n]/.test(value)) {
    headers[name] = value;
  }
  return headers;
}

export async function reportReadOnlyWrite(
  error: unknown,
  surface: "chat" | "google_drive"
): Promise<boolean> {
  if (pgError(error).code !== "25006") {
    return false;
  }

  const event = { event: "database_write_read_only", code: "25006", surface };
  console.error(event.event, event);

  const url = process.env.ALERT_WEBHOOK_URL;
  const now = Date.now();
  if (url && now - lastAlertAt >= 60_000) {
    lastAlertAt = now;
    try {
      const result = await fetch(url, {
        method: "POST",
        headers: alertWebhookHeaders(),
        body: JSON.stringify({
          ...event,
          text: "ZOOKA database rejected a write (25006).",
        }),
        redirect: "error",
        signal: AbortSignal.timeout(2000),
      });
      if (!result.ok) {
        console.error("Database incident alert rejected", {
          status: result.status,
        });
      }
    } catch {
      console.error("Database incident alert could not be delivered");
    }
  }

  return true;
}
