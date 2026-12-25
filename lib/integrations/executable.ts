import "server-only";

import { sql } from "drizzle-orm";
import { adminDb, db } from "@/lib/db/queries";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { appendAudit } from "@/lib/integrations/catalog";

/**
 * Proof that a connector is EXECUTABLE: a real agent tool on that provider succeeded for this
 * workspace. Recorded in integration_audit (action "tool.success", tool name and execution id
 * only, never the input or output), at most once per workspace, actor and provider every 10 minutes per instance.
 */
export const TOOL_SUCCESS_ACTION = "tool.success";
/** Every real tool call, once per call. Separate from TOOL_SUCCESS_ACTION, which is a badge. */
export const TOOL_EXECUTED_ACTION = "tool.executed";

// Discovery and authentication checks belong in the execution history. They do
// not prove that an operation against the connected provider worked.
const CONNECTOR_CHECK_TOOLS = [
  "describeConnector",
  "getIntegrationConnectLink",
  "getIntegrationPlaybook",
  "listConnectorMatrix",
  "listIntegrationCatalog",
  "testConnectorConnection",
  "verifyIntegration",
];

/**
 * Execution ids already written, so a retried or replayed call cannot be counted twice.
 * Bounded: the oldest entries fall out, which only risks a duplicate after 5,000 calls in one
 * process, and the audit row itself carries the id for de-duplication downstream.
 */
const writtenExecutions = new Set<string>();
const WRITTEN_LIMIT = 5000;
const THROTTLE_MS = 10 * 60_000;
const lastWrite = new Map<string, number>();

export function shouldRecordToolSuccess(
  workspaceId: string,
  providerId: string,
  now: number = Date.now(),
  userId?: string | null
): boolean {
  const key = JSON.stringify([workspaceId, userId ?? null, providerId]);
  const previous = lastWrite.get(key);
  if (previous !== undefined && now - previous < THROTTLE_MS) {
    return false;
  }
  lastWrite.set(key, now);
  return true;
}

export function recordToolSuccess(input: {
  workspaceId: string;
  providerId: string | null;
  userId?: string | null;
  tool: string;
  executionId?: string;
}): void {
  if (
    !input.providerId ||
    !input.tool ||
    CONNECTOR_CHECK_TOOLS.includes(input.tool) ||
    !shouldRecordToolSuccess(
      input.workspaceId,
      input.providerId,
      Date.now(),
      input.userId
    )
  ) {
    return;
  }
  appendAudit({
    workspaceId: input.workspaceId,
    providerId: input.providerId,
    userId: input.userId ?? null,
    action: TOOL_SUCCESS_ACTION,
    detail: { tool: input.tool, executionId: input.executionId ?? null },
  }).catch(() => undefined);
}

/** Only this member’s operation timestamps in their current workspace. */
export async function executableProviders(
  workspaceId: string,
  userId: string
): Promise<Record<string, string>> {
  if (!workspaceId || !userId) {
    return {};
  }
  try {
    // The audit ledger is service-only under RLS (0057/0058). Check current
    // membership in the same statement, even if it changed since sign-in.
    const query = sql`
      select provider, max(created_at) as at
      from integration_audit
      where workspace_id = ${workspaceId}
        and user_id = ${userId}
        and action = ${TOOL_SUCCESS_ACTION}
        and exists (
          select 1 from "OrganizationMember" m
          where m."organizationId" = integration_audit.workspace_id
            and m."userId" = ${userId}
        )
        and integration_audit.user_id = ${userId}
        and jsonb_typeof(detail -> 'tool') = 'string'
        and detail ->> 'tool' <> ''
        and detail ->> 'tool' not in (${sql.join(
          CONNECTOR_CHECK_TOOLS.map((tool) => sql`${tool}`),
          sql`, `
        )})
        and created_at >= now() - interval '7 days'
      group by provider
    `;
    // Use the same handle as appendAudit. In shared mode, keep the savepoint
    // so a missing audit table cannot abort the directory's transaction.
    let rows: unknown;
    if (tenantScopeEnabled()) {
      rows = await adminDb().execute(query);
    } else if (commanderActiveDb()) {
      rows = await db.transaction((tx) => tx.execute(query));
    } else {
      rows = await db.execute(query);
    }
    return Object.fromEntries(
      (rows as { provider: string; at: string | Date }[]).map((r) => [
        r.provider,
        new Date(r.at).toISOString(),
      ])
    );
  } catch {
    return {};
  }
}

/**
 * Record one tool call, whatever its outcome.
 *
 * `recordToolSuccess` above is deliberately throttled to once per actor and provider per 10 minutes: it
 * answers "is this connector usable right now", not "what happened". That throttle is why only 55
 * successes exist in production while 237 agent runs do. This writes a row per call instead, keyed
 * by the execution id so a retry is not a second execution.
 */
export async function recordToolExecution(input: {
  workspaceId: string;
  providerId: string | null;
  userId?: string | null;
  tool: string;
  executionId: string;
  status: string;
  durationMs?: number | null;
  errorCode?: string | null;
  approved?: boolean;
  attempts?: number | null;
}): Promise<boolean> {
  if (!input.executionId) {
    return false;
  }
  if (writtenExecutions.has(input.executionId)) {
    return false;
  }
  if (writtenExecutions.size >= WRITTEN_LIMIT) {
    const oldest = writtenExecutions.values().next().value;
    if (oldest !== undefined) {
      writtenExecutions.delete(oldest);
    }
  }
  writtenExecutions.add(input.executionId);
  try {
    await appendAudit({
      workspaceId: input.workspaceId,
      providerId: input.providerId ?? "internal",
      userId: input.userId ?? null,
      action: TOOL_EXECUTED_ACTION,
      detail: {
        tool: input.tool,
        executionId: input.executionId,
        status: input.status,
        durationMs: input.durationMs ?? null,
        errorCode: input.errorCode ?? null,
        approved: input.approved ?? false,
        attempts: input.attempts ?? null,
      },
    });
    return true;
  } catch (error) {
    console.error("[tool-execution] audit write failed", {
      tool: input.tool,
      executionId: input.executionId,
      message: (error as Error)?.message?.slice(0, 120),
    });
    return false;
  }
}
