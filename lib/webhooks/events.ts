import { captureException } from "@sentry/nextjs";
import { and, eq, sql } from "drizzle-orm";
import { adminDb } from "@/lib/db/queries";
import { webhookEvent } from "@/lib/db/schema";

/**
 * Records a webhook delivery exactly once. Returns true when this delivery is the
 * first one (process it), false when it is a duplicate (acknowledge and skip).
 * Fails open by default; callers can fail closed if duplicate actions are unsafe.
 */
export async function claimWebhookEvent(input: {
  provider: string;
  externalId: string;
  payload?: unknown;
  failClosed?: boolean;
  /** Propagate storage failures so that callers can request a delivery retry. */
  throwOnError?: boolean;
}): Promise<boolean> {
  try {
    const inserted = await adminDb()
      .insert(webhookEvent)
      .values({
        provider: input.provider,
        externalId: input.externalId,
        payload: (input.payload ?? null) as never,
      })
      .onConflictDoNothing({
        target: [webhookEvent.provider, webhookEvent.externalId],
      })
      .returning({ id: webhookEvent.id });
    return inserted.length > 0;
  } catch (error) {
    if (input.throwOnError) {
      // Do not expose database errors, which may contain workspace details.
      const failure = new Error("webhook_storage_unavailable");
      captureException(failure, { tags: { area: "webhook-idempotency" } });
      throw failure;
    }
    captureException(error, { tags: { area: "webhook-idempotency" } });
    return !input.failClosed;
  }
}

/** Frees a claim so the provider retry can be processed again. */
export async function releaseWebhookEvent(input: {
  provider: string;
  externalId: string;
}): Promise<void> {
  try {
    await adminDb()
      .delete(webhookEvent)
      .where(
        and(
          eq(webhookEvent.provider, input.provider),
          eq(webhookEvent.externalId, input.externalId)
        )
      );
  } catch (error) {
    captureException(error, { tags: { area: "webhook-idempotency" } });
  }
}

/**
 * Marks a claimed delivery as handled and drops the stored body.
 *
 * The claim row doubles as the durable work record: the raw delivery is stored
 * while it is pending, so a background run that never finished (instance
 * recycled after the 200 to Meta) can be replayed by the drain route instead of
 * being lost with the claim still held.
 */
export async function markWebhookEventProcessed(input: {
  provider: string;
  externalId: string;
}): Promise<void> {
  try {
    await adminDb()
      .update(webhookEvent)
      .set({ payload: { stage: "done" } as never })
      .where(
        and(
          eq(webhookEvent.provider, input.provider),
          eq(webhookEvent.externalId, input.externalId)
        )
      );
  } catch (error) {
    captureException(error, { tags: { area: "webhook-idempotency" } });
  }
}

export interface PendingWebhookEvent {
  externalId: string;
  rawBody: string;
  receivedAt: Date;
}

/**
 * Deliveries that were claimed but never marked done. Only rows older than
 * `olderThanSeconds` are returned so a delivery that is still in flight is
 * never processed twice.
 */
export async function listPendingWebhookEvents(input: {
  provider: string;
  olderThanSeconds: number;
  limit?: number;
}): Promise<PendingWebhookEvent[]> {
  try {
    const rows = (await adminDb().execute(sql`
      SELECT "externalId",
             "payload"->>'raw' AS "rawBody",
             "receivedAt"
      FROM "WebhookEvent"
      WHERE provider = ${input.provider}
        AND "payload"->>'stage' = 'pending'
        AND "receivedAt" < now() - (${input.olderThanSeconds} || ' seconds')::interval
      ORDER BY "receivedAt" ASC
      LIMIT ${input.limit ?? 20}
    `)) as unknown as PendingWebhookEvent[];
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    captureException(error, { tags: { area: "webhook-drain" } });
    return [];
  }
}
