/**
 * Meta delivery-status events for the WhatsApp gateway.
 *
 * Meta reports the life of an outbound message on the same webhook as inbound
 * traffic: `sent`, `delivered`, `read` and `failed`. The gateway used to
 * acknowledge those deliveries and drop them, so a reply that Meta accepted but
 * could not deliver still looked `sent` forever. This module turns those events
 * into a small, explicit list the route can apply to the stored outbound row.
 *
 * It is pure: parsing only, no database, no logging of message bodies.
 */

export type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

export interface DeliveryStatusEvent {
  /** Meta's id of the outbound message this status belongs to. */
  messageId: string;
  status: DeliveryStatus;
  recipientId: string | null;
  /** Meta's error code when status is `failed`, else null. */
  errorCode: number | null;
  errorTitle: string | null;
}

const KNOWN: readonly DeliveryStatus[] = [
  "sent",
  "delivered",
  "read",
  "failed",
];

function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return (
    typeof value === "string" && (KNOWN as readonly string[]).includes(value)
  );
}

interface MetaStatusEntry {
  id?: string;
  status?: string;
  recipient_id?: string;
  errors?: { code?: number; title?: string }[];
}

/**
 * Reads every delivery-status event in a Meta payload, in order.
 * Unknown statuses are skipped rather than guessed.
 */
export function readDeliveryStatuses(rawBody: string): DeliveryStatusEvent[] {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return [];
  }
  const entries = (payload as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) {
    return [];
  }
  const events: DeliveryStatusEvent[] = [];
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) {
      continue;
    }
    for (const change of changes) {
      const statuses = (change as { value?: { statuses?: unknown } })?.value
        ?.statuses;
      if (!Array.isArray(statuses)) {
        continue;
      }
      for (const status of statuses as MetaStatusEntry[]) {
        if (!status?.id || !isDeliveryStatus(status.status)) {
          continue;
        }
        const error = Array.isArray(status.errors)
          ? status.errors[0]
          : undefined;
        events.push({
          messageId: status.id,
          status: status.status,
          recipientId: status.recipient_id ?? null,
          errorCode: typeof error?.code === "number" ? error.code : null,
          errorTitle: typeof error?.title === "string" ? error.title : null,
        });
      }
    }
  }
  return events;
}

/** True when a delivery carries nothing but status updates. */
export function hasOnlyStatuses(rawBody: string): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return false;
  }
  const changes = (payload as { entry?: { changes?: unknown[] }[] })?.entry?.[0]
    ?.changes;
  if (!Array.isArray(changes)) {
    return false;
  }
  return changes.every((change) => {
    const value = (change as { value?: Record<string, unknown> })?.value;
    if (!value) {
      return true;
    }
    const messages = value.messages;
    return !Array.isArray(messages) || messages.length === 0;
  });
}
