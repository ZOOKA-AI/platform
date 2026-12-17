import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSupportSummary, handleSupportMessage } from "@/lib/support/inbox";

/**
 * Internal endpoint for the WhatsApp support centre.
 *
 * Meta's webhook is received by n8n, which holds the verified callback and the
 * single send node. This route is the product's brain: it records the message,
 * writes the conversation, enforces the free service-message ceiling and returns
 * the reply n8n may send. It is protected by a shared key because it is called
 * server-to-server, never from a browser.
 *
 * It lives under /api/webhooks because the proxy only passes machine callers
 * through on that prefix. Under /api/support the proxy answered 401 before the
 * handler ran, so a correct key was refused exactly like a missing one.
 */
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const expected = process.env.SUPPORT_INGEST_KEY;
  const header = request.headers.get("authorization") ?? "";
  const given = header.replace(/^Bearer\s+/i, "").trim();
  if (!expected || !given) {
    return false;
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!process.env.SUPPORT_INGEST_KEY) {
    return NextResponse.json(
      { error: "Support ingest key is not configured" },
      { status: 503 }
    );
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const decision = await handleSupportMessage({
    waId: String(body.waId ?? ""),
    text: String(body.text ?? ""),
    messageId: body.messageId ? String(body.messageId) : null,
    profileName: body.profileName ? String(body.profileName) : null,
  });

  return NextResponse.json(decision, {
    headers: { "cache-control": "no-store" },
  });
}

export async function GET(request: Request) {
  if (!process.env.SUPPORT_INGEST_KEY) {
    return NextResponse.json(
      { error: "Support ingest key is not configured" },
      { status: 503 }
    );
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const summary = await getSupportSummary();
  return NextResponse.json(summary, {
    headers: { "cache-control": "no-store" },
  });
}
