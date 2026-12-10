import { NextResponse } from "next/server";
import {
  listPendingWebhookEvents,
  markWebhookEventProcessed,
} from "@/lib/webhooks/events";
import { processInbound } from "@/lib/webhooks/whatsapp-inbound";

/**
 * Replays WhatsApp deliveries that were claimed but never finished.
 *
 * The gateway answers Meta in seconds and does the support work afterwards. If
 * the instance is recycled in that window the claim stays `pending` with the raw
 * body stored, and nothing would ever process it. This route drains those rows.
 *
 * Guard rails:
 * - bearer token `SUPPORT_INGEST_KEY`, the same server-side secret the support
 *   centre already uses; no public access and no browser cookie path.
 * - only rows older than 90 seconds, so an in-flight delivery is never replayed.
 * - small batch, so one call stays inside the function budget.
 */
export const maxDuration = 60;

const MIN_AGE_SECONDS = 90;
const BATCH = 10;

function authorized(request: Request): boolean {
  const expected = process.env.SUPPORT_INGEST_KEY;
  if (!expected) {
    return false;
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return token.length > 0 && token === expected;
}

async function drain() {
  const pending = await listPendingWebhookEvents({
    provider: "whatsapp-gateway",
    olderThanSeconds: MIN_AGE_SECONDS,
    limit: BATCH,
  });
  let replayed = 0;
  for (const row of pending) {
    await processInbound(row.rawBody);
    await markWebhookEventProcessed({
      provider: "whatsapp-gateway",
      externalId: row.externalId,
    });
    replayed += 1;
  }
  return { scanned: pending.length, replayed };
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await drain(), {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  return GET(request);
}
