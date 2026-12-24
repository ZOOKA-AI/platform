import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { after } from "next/server";
import { z } from "zod";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { isInternalWorkspace } from "@/lib/computer/metering";
import { internalBudgetConnection } from "@/lib/db/internal-budget-client";
import { realtimeLedgerCanTrackCalls } from "@/lib/live/realtime-deadline-worker";
import { openInternalRealtimeCall } from "@/lib/live/realtime-internal-call";
import { stopWorkerAlive } from "@/lib/live/realtime-stop-worker";

export const maxDuration = 240;

const callDurationMs = 150_000;
const headers = { "Cache-Control": "no-store" };
const closeRequest = z.object({ operationId: z.uuid() }).strict();
const openRequest = closeRequest.extend({
  offer: z.string().min(1).max(65_536),
});

function settings() {
  const apiKey = process.env.OPENAI_REALTIME_API_KEY;
  const reservedMicros = Number(
    process.env.ZOOKA_REALTIME_INTERNAL_RESERVED_MICROS
  );
  // The approved reservation must cover the provider's maximum charge for this call window.
  if (
    process.env.ZOOKA_REALTIME_INTERNAL_ENABLED !== "1" ||
    !apiKey ||
    !process.env.DATABASE_URL_INTERNAL_BUDGET ||
    !Number.isSafeInteger(reservedMicros) ||
    reservedMicros < 1 ||
    reservedMicros > 50_000_000
  ) {
    return null;
  }
  return { apiKey, reservedMicros };
}

async function actor() {
  const context = await requireWorkspaceRole("owner");
  if (!context || !isInternalWorkspace(context.organizationId)) {
    return null;
  }
  return { workspaceId: context.organizationId, userId: context.user.id };
}

function scopedOperation(
  principal: NonNullable<Awaited<ReturnType<typeof actor>>>,
  operationId: string
) {
  const id = createHash("sha256")
    .update(
      JSON.stringify([
        "live",
        principal.workspaceId,
        principal.userId,
        operationId.toLowerCase(),
      ])
    )
    .digest("hex");
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`;
}

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

function sameOrigin(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

async function payload(request: Request) {
  if (Number(request.headers.get("content-length")) > 140_000) {
    return null;
  }
  const text = await request.text();
  if (text.length > 140_000) {
    return null;
  }
  return JSON.parse(text) as unknown;
}

async function financeReady() {
  try {
    return await realtimeLedgerCanTrackCalls(await internalBudgetConnection());
  } catch {
    return false;
  }
}

/** The independent stop must be running before any call starts. Unknown reads as down. */
async function stopReady() {
  try {
    return await stopWorkerAlive(await internalBudgetConnection());
  } catch {
    return false;
  }
}

export async function GET() {
  if (!settings() || !(await actor())) {
    return Response.json({ available: false }, { headers });
  }
  if (!(await financeReady())) {
    return Response.json(
      { available: false, reason: "finance_unavailable" },
      { headers }
    );
  }
  if (!(await stopReady())) {
    return Response.json(
      { available: false, reason: "stop_worker_unavailable" },
      { headers }
    );
  }
  return Response.json({ available: true }, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return failure(403, "forbidden_origin");
  }
  const config = settings();
  if (!config) {
    return failure(503, "realtime_unavailable");
  }
  const principal = await actor();
  if (!principal) {
    return failure(403, "realtime_forbidden");
  }
  const parsed = openRequest.safeParse(
    await payload(request).catch(() => null)
  );
  if (!parsed.success) {
    return failure(400, "invalid_request");
  }
  if (!(await financeReady())) {
    return failure(503, "finance_unavailable");
  }
  // Checked after the request is validated and before any reservation or provider contact.
  if (!(await stopReady())) {
    return failure(503, "stop_worker_unavailable");
  }

  const operationId = scopedOperation(principal, parsed.data.operationId);
  const startedAt = Date.now();
  let opened: Awaited<ReturnType<typeof openInternalRealtimeCall>> | undefined;
  try {
    const call = await openInternalRealtimeCall({
      ...config,
      operationId,
      offer: parsed.data.offer,
      maxDurationMs: callDurationMs,
    });
    opened = call;
    after(async () => {
      try {
        const sql = await internalBudgetConnection();
        while (
          !request.signal.aborted &&
          Date.now() - startedAt < callDurationMs
        ) {
          const [state] = await sql<{ ended: boolean; closing: boolean }[]>`
            SELECT "liveEndedAt" IS NOT NULL AS ended,
              "liveDeadlineAt" <= clock_timestamp() + interval '8 seconds' AS closing
            FROM public."InternalExecutionBudget"
            WHERE "operationId" = ${operationId}::uuid AND "service" = 'live'
          `;
          if (state?.ended) {
            return;
          }
          if (!state || state.closing) {
            break;
          }
          await delay(1000);
        }
      } catch {
        // If supervision fails, attempt to close immediately. The durable worker backs this up.
      }
      await call
        .close()
        .catch(() =>
          console.error("Realtime call close could not be confirmed.")
        );
    });
    return new Response(call.answer, {
      headers: { ...headers, "Content-Type": "application/sdp" },
    });
  } catch {
    await opened
      ?.close()
      .catch(() =>
        console.error("Realtime call close could not be confirmed.")
      );
    return failure(503, "realtime_unavailable");
  }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) {
    return failure(403, "forbidden_origin");
  }
  const principal = await actor();
  if (!principal) {
    return failure(403, "realtime_forbidden");
  }
  const parsed = closeRequest.safeParse(
    await payload(request).catch(() => null)
  );
  if (!parsed.success) {
    return failure(400, "invalid_request");
  }

  try {
    const sql = await internalBudgetConnection();
    // Give the process holding the original sideband the first chance to settle
    // before the independent deadline worker takes over.
    await sql`
      UPDATE public."InternalExecutionBudget"
      SET "liveDeadlineAt" = LEAST("liveDeadlineAt", clock_timestamp() + interval '8 seconds')
      WHERE "operationId" = ${scopedOperation(principal, parsed.data.operationId)}::uuid
        AND "service" = 'live' AND "liveDeadlineAt" IS NOT NULL AND "liveEndedAt" IS NULL
    `;
    return new Response(null, { status: 202, headers });
  } catch {
    return failure(503, "realtime_unavailable");
  }
}
