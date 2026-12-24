import { sql } from "drizzle-orm";
import { createThrottle } from "@/lib/auth/throttle";
import { verifyMcpKey } from "@/lib/db/mcp-keys";
import { db } from "@/lib/db/queries";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { delivery, receipt } from "@/lib/settings/events";
import { claimWebhookEvent } from "@/lib/webhooks/events";

const quota = createThrottle({ limit: 60, windowMs: 60_000 });

export async function POST(request: Request) {
  const token = /^Bearer ([^\s]+)$/i.exec(
    request.headers.get("authorization") ?? ""
  )?.[1];
  const key = token && token.length <= 256 ? await verifyMcpKey(token) : null;
  if (!key) {
    return new Response(null, { status: 401 });
  }
  if (!quota.check(key.organizationId).allowed) {
    return new Response(null, { status: 429 });
  }
  if (
    !/^application\/json(?:;|$)/i.test(
      request.headers.get("content-type") ?? ""
    )
  ) {
    return new Response(null, { status: 415 });
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return new Response(null, { status: 400 });
  }
  let data: ReturnType<typeof delivery.parse>;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let body = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      bytes += value.byteLength;
      if (bytes > 1024) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      body += decoder.decode(value, { stream: true });
    }
    data = delivery.parse(JSON.parse(body + decoder.decode()));
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    // Revalidate after reading the body, inside the workspace transaction.
    // The shared delivery ledger only receives a namespaced id and event kind.
    const active = await runInTenantPhase(
      { organizationId: key.organizationId, userId: key.userId },
      async () => {
        const rows = await db.execute(sql`
          UPDATE mcp_api_key SET last_used_at = now()
          WHERE organization_id = ${key.organizationId}
            AND id = ${key.keyId} AND revoked_at IS NULL
          RETURNING id
        `);
        return rows.length === 1;
      }
    );
    if (!active) {
      return new Response(null, { status: 401 });
    }
    const inserted = await claimWebhookEvent(receipt(key.organizationId, data));
    return Response.json({ received: true, duplicate: !inserted });
  } catch {
    return new Response(null, { status: 503 });
  }
}
