import { captureException } from "@sentry/nextjs";
import {
  applyDeliveryStatus,
  handleSupportMessage,
  recordSupportDelivery,
} from "@/lib/support/inbox";
import { markWebhookEventProcessed } from "@/lib/webhooks/events";
import { readDeliveryStatuses } from "@/lib/webhooks/whatsapp-status";

/**
 * The inbound half of the WhatsApp gateway: read the text messages, ask the
 * support centre for one decision, perform exactly one send, and record what
 * happened on the exact row that produced it.
 *
 * It lives outside the route so the same code can be replayed by the drain route
 * when a background run never finished, and so it can be unit tested without a
 * request object.
 */

interface InboundMessage {
  id: string;
  from: string;
  text: string;
  profileName: string | null;
}

/** Reads only plain text messages; every other type is ignored, never guessed. */
export function extractInboundMessages(rawBody: string): InboundMessage[] {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return [];
  }
  const out: InboundMessage[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) {
    return out;
  }
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) {
      continue;
    }
    for (const change of changes) {
      const value = (change as { value?: Record<string, unknown> })?.value;
      if (!value) {
        continue;
      }
      const contacts = value.contacts as
        | { wa_id?: string; profile?: { name?: string } }[]
        | undefined;
      const messages = value.messages as
        | {
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
          }[]
        | undefined;
      if (!Array.isArray(messages)) {
        continue;
      }
      for (const message of messages) {
        if (message?.type !== "text") {
          continue;
        }
        const body = message.text?.body?.trim() ?? "";
        if (!message.id || !message.from || !body) {
          continue;
        }
        const profile = Array.isArray(contacts)
          ? contacts.find((c) => c?.wa_id === message.from)?.profile?.name
          : undefined;
        out.push({
          id: message.id,
          from: message.from,
          text: body,
          profileName: profile ?? null,
        });
      }
    }
  }
  return out;
}

export async function sendWhatsAppText(
  to: string,
  body: string
): Promise<{ ok: boolean; messageId: string | null }> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  // Fail closed: the business number is always the configured one, never the
  // one a payload claims.
  if (!(token && phoneNumberId)) {
    return { ok: false, messageId: null };
  }
  try {
    const response = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { body },
        }),
        signal: AbortSignal.timeout(12_000),
      }
    );
    if (!response.ok) {
      return { ok: false, messageId: null };
    }
    // Meta returns the wamid of the message it accepted; storing it is what lets
    // a later `delivered` or `failed` status find this exact row.
    const payload = (await response.json().catch(() => null)) as {
      messages?: { id?: string }[];
    } | null;
    return { ok: true, messageId: payload?.messages?.[0]?.id ?? null };
  } catch (error) {
    captureException(error, { tags: { area: "whatsapp-gateway-send" } });
    return { ok: false, messageId: null };
  }
}

/**
 * Applies Meta delivery statuses to the stored outbound rows. Status events are
 * idempotent, so they are applied without a claim and never block the reply.
 */
export async function processDeliveryStatuses(rawBody: string): Promise<void> {
  const statuses = readDeliveryStatuses(rawBody);
  for (const status of statuses) {
    await applyDeliveryStatus({
      messageId: status.messageId,
      status: status.status,
    });
  }
}

/** The whole inbound path: decide, send, record. Never throws to the caller. */
export async function processInbound(rawBody: string): Promise<void> {
  await processDeliveryStatuses(rawBody);
  const messages = extractInboundMessages(rawBody);
  for (const message of messages) {
    try {
      const decision = await handleSupportMessage({
        waId: message.from,
        text: message.text,
        messageId: message.id,
        profileName: message.profileName,
      });
      if (decision.send && decision.reply) {
        const sent = await sendWhatsAppText(message.from, decision.reply);
        await recordSupportDelivery({
          outboundId: decision.outboundId,
          ok: sent.ok,
          outboundMessageId: sent.messageId,
        });
      }
      // The delivery is finished only now, so a crash before this point leaves
      // the claim replayable by the drain route instead of silently lost.
      await markWebhookEventProcessed({
        provider: "whatsapp-gateway",
        externalId: message.id,
      });
    } catch (error) {
      captureException(error, { tags: { area: "whatsapp-gateway-inline" } });
    }
  }
}
