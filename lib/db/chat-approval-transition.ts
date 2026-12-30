import { sql } from "drizzle-orm";

export interface ChatApprovalTransition {
  chatId: string;
  messageId: string;
  organizationId: string;
  userId: string;
  index: number;
  expected: unknown;
  next: unknown;
  append?: unknown[];
  requireLatest?: boolean;
}

/**
 * The expected tool part is the compare-and-swap guard. PostgreSQL rechecks it
 * after acquiring the message row lock, so only one request can claim a call.
 */
export function chatApprovalTransition({
  chatId,
  messageId,
  organizationId,
  userId,
  index,
  expected,
  next,
  append = [],
  requireLatest = false,
}: ChatApprovalTransition) {
  return sql`
    UPDATE public."Message_v2" AS m
    SET parts = (jsonb_set(
      m.parts::jsonb, ARRAY[${String(index)}]::text[], ${JSON.stringify(next)}::jsonb, false
    ) || ${JSON.stringify(append)}::jsonb)::json
    FROM public."Chat" AS c
    WHERE m."chatId" = c.id
      AND c.id = ${chatId}::uuid
      AND c."organizationId" = ${organizationId}::uuid
      AND c."userId" = ${userId}::uuid
      AND c."deletedAt" IS NULL
      AND m.id = ${messageId}::uuid
      AND m.role = 'assistant'
      AND (m.parts::jsonb -> ${index}::integer) = ${JSON.stringify(expected)}::jsonb
      AND (NOT ${requireLatest}::boolean OR NOT EXISTS (
        SELECT 1 FROM public."Message_v2" AS newer
        WHERE newer."chatId" = m."chatId"
          AND (newer."createdAt", newer.id) > (m."createdAt", m.id)
      ))
    RETURNING m.parts
  `;
}
