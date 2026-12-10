import { captureException } from "@sentry/nextjs";
import { after, NextResponse } from "next/server";

import {
  claimWebhookEvent,
  markWebhookEventProcessed,
  releaseWebhookEvent,
} from "@/lib/webhooks/events";
import {
  createMemoryLimiter,
  createSharedRateLimiter,
  postgresRateLimitStore,
} from "@/lib/webhooks/rate-limit";
import { processInbound } from "@/lib/webhooks/whatsapp-inbound";
import { verifyWhatsAppChallenge } from "@/lib/webhooks/whatsapp";
import {
  type GatewayOutcome,
  processDelivery,
} from "@/lib/webhooks/whatsapp-gateway";

/**
 * Meta webhook ingress (secure gateway).
 *
 * Meta must never reach n8n directly: n8n cannot verify `X-Hub-Signature-256`
 * because this n8n build does not preserve the raw JSON body. This route is the
 * only component that sees an unverified delivery. It verifies the signature
 * against the app secret, claims each Meta message id exactly once, answers Meta
 * immediately, and then does the work itself: the support centre decides the
 * reply and this route performs the single outbound send with the pinned
 * business number.
 *
 * The n8n hop is kept behind `N8N_WHATSAPP_FORWARD_ENABLED` and is off by
 * default, because two processors would answer the same message twice.
 */
export const maxDuration = 60;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;

/**
 * Counted in Postgres so every serverless instance shares one window; the
 * per-instance window is only the degraded path when the counter cannot be
 * written. A blocked caller still cannot duplicate work, because message ids are
 * claimed in the database too.
 */
const isRateLimited = createSharedRateLimiter({
  store: postgresRateLimitStore(),
  limit: RATE_LIMIT_MAX,
  windowSeconds: RATE_LIMIT_WINDOW_MS / 1000,
  fallback: createMemoryLimiter({
    limit: RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_MS / 1000,
  }),
  onSharedFailure: (error) => {
    captureException(error, { tags: { area: "whatsapp-rate-limit" } });
  },
});

function clientKeyOf(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "unknown";
}

async function forwardToN8n(
  rawBody: string,
  messageIds: string[]
): Promise<boolean> {
  if (process.env.N8N_WHATSAPP_FORWARD_ENABLED !== "1") {
    // Inline processing owns this delivery; there is nothing to forward.
    return true;
  }
  const forwardUrl = process.env.N8N_WHATSAPP_FORWARD_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  if (!(forwardUrl && secret)) {
    return true;
  }
  try {
    const response = await fetch(forwardUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-n8n-secret": secret,
        "x-wa-message-ids": messageIds.join(","),
      },
      body: rawBody,
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch (error) {
    captureException(error, { tags: { area: "whatsapp-gateway-forward" } });
    return true;
  }
}

function toResponse(outcome: GatewayOutcome) {
  const headers = { "cache-control": "no-store" };
  switch (outcome.action) {
    case "forward":
      return NextResponse.json(
        { received: true, queued: outcome.messageIds.length },
        { status: 200, headers }
      );
    case "duplicate":
      return NextResponse.json(
        { received: true, duplicate: true },
        { status: 200, headers }
      );
    default:
      return NextResponse.json(
        { error: outcome.reason },
        { status: outcome.status, headers }
      );
  }
}

export function GET(request: Request) {
  return verifyWhatsAppChallenge(request);
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const clientKey = clientKeyOf(request);

  const outcome = await processDelivery(
    {
      rawBody,
      signature: request.headers.get("x-hub-signature-256"),
      clientKey,
    },
    {
      appSecret: process.env.WHATSAPP_APP_SECRET,
      expectedPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
      isRateLimited,
      claim: (externalId) =>
        claimWebhookEvent({
          provider: "whatsapp-gateway",
          externalId,
          payload: { stage: "pending", raw: rawBody },
          failClosed: true,
        }),
      release: (externalId) =>
        releaseWebhookEvent({ provider: "whatsapp-gateway", externalId }),
      forward: forwardToN8n,
      onRejected: ({ reason, clientKey: key, detail }) => {
        // Never log the body, a signature or a secret: only the verdict.
        console.warn(
          JSON.stringify({
            area: "whatsapp-gateway",
            verdict: "rejected",
            reason,
            clientKey: key,
            senderDetail: detail ?? null,
            at: new Date().toISOString(),
          })
        );
        if (reason === "signature_invalid" || reason === "signature_missing") {
          captureException(new Error(`WhatsApp gateway rejected: ${reason}`), {
            tags: { area: "whatsapp-gateway", reason },
            level: "warning",
          });
        }
      },
    }
  );

  if (outcome.action === "forward" && outcome.messageIds.length > 0) {
    // Meta needs its answer in seconds; the support work happens after it.
    after(() => processInbound(rawBody));
  }

  return toResponse(outcome);
}
