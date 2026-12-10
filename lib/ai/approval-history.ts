/**
 * Server-bound tool approvals.
 *
 * When the user answers an Approve/Deny prompt (and on every later turn of a
 * chat that has answered approvals), the browser sends the whole conversation
 * back. Trusting that copy would let a client forge history: change a pending
 * call's input, invent an "approved" call the model never proposed, or replay
 * an approval that was already used. So the history is rebuilt from the
 * database, and the client may contribute exactly two things:
 *
 *  1. approve/deny decisions. A decision is applied only if the stored part has
 *     the same toolCallId, tool type and approval id, is still
 *     "approval-requested", and belongs to a message newer than the time limit.
 *     A decision on a part the server already decided or executed is ignored
 *     (the stored state wins, so nothing runs twice). A decision on a call the
 *     server never stored, or with another type or approval id, is refused.
 *  2. a new trailing user message (the next turn of the conversation).
 *
 * Everything else the client sends is dropped. Workspace and user binding come
 * from the caller: the persisted messages are read for the caller's workspace,
 * and only the chat owner may send this kind of request.
 */

export const APPROVAL_TTL_MS = 30 * 60 * 1000;

const MAX_REASON_LENGTH = 500;

type PersistedMessage = {
  id: string;
  role: string;
  parts: unknown;
  createdAt: Date | string | null | undefined;
};

type Decision = {
  toolCallId: string;
  type: string;
  approvalId: string;
  approved: boolean;
  reason?: string;
};

export type ApprovalRebuild<M> =
  | { ok: true; messages: M[]; decisions: number; appliedApprovalToolCallIds: string[]; newUserMessage: boolean }
  | {
      ok: false;
      reason: "no_decision" | "unknown_or_used" | "expired" | "malformed";
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function collectDecisions(
  clientMessages: readonly unknown[]
): Decision[] | null {
  const decisions: Decision[] = [];
  for (const message of clientMessages) {
    if (!isRecord(message) || !Array.isArray(message.parts)) continue;
    for (const part of message.parts) {
      if (!isRecord(part) || part.state !== "approval-responded") continue;
      const approval = part.approval;
      if (
        typeof part.type !== "string" ||
        !part.type.startsWith("tool-") ||
        typeof part.toolCallId !== "string" ||
        !isRecord(approval) ||
        typeof approval.id !== "string" ||
        typeof approval.approved !== "boolean"
      ) {
        return null;
      }
      decisions.push({
        toolCallId: part.toolCallId,
        type: part.type,
        approvalId: approval.id,
        approved: approval.approved,
        reason:
          typeof approval.reason === "string"
            ? approval.reason.slice(0, MAX_REASON_LENGTH)
            : undefined,
      });
    }
  }
  return decisions;
}

function trailingNewUserMessage(
  clientMessages: readonly unknown[],
  persistedIds: ReadonlySet<string>
): { id: string; role: "user"; parts: unknown[] } | null {
  const last = clientMessages.at(-1);
  if (
    !isRecord(last) ||
    last.role !== "user" ||
    typeof last.id !== "string" ||
    persistedIds.has(last.id) ||
    !Array.isArray(last.parts)
  ) {
    return null;
  }
  return { id: last.id, role: "user", parts: last.parts };
}

export function rebuildApprovalHistory<
  M extends { id: string; parts: unknown[] },
>(
  clientMessages: readonly unknown[] | undefined,
  persisted: readonly PersistedMessage[],
  toUiMessages: (rows: PersistedMessage[]) => M[],
  now: Date = new Date()
): ApprovalRebuild<M> {
  const client = clientMessages ?? [];
  const decisions = collectDecisions(client);
  if (decisions === null) return { ok: false, reason: "malformed" };

  // Work on a deep copy: the persisted rows stay untouched.
  const rows = structuredClone([...persisted]) as PersistedMessage[];
  const stored = new Map<
    string,
    { part: Record<string, unknown>; createdAt: PersistedMessage["createdAt"] }
  >();
  for (const row of rows) {
    if (row.role !== "assistant" || !Array.isArray(row.parts)) continue;
    for (const part of row.parts) {
      if (isRecord(part) && typeof part.toolCallId === "string") {
        stored.set(part.toolCallId, { part, createdAt: row.createdAt });
      }
    }
  }

  const seen = new Set<string>();
  const appliedApprovalToolCallIds: string[] = [];
  for (const decision of decisions) {
    if (seen.has(decision.toolCallId)) {
      return { ok: false, reason: "unknown_or_used" };
    }
    seen.add(decision.toolCallId);
    const entry = stored.get(decision.toolCallId);
    const storedApproval =
      entry && isRecord(entry.part.approval) ? entry.part.approval : null;
    if (
      !entry ||
      entry.part.type !== decision.type ||
      !storedApproval ||
      storedApproval.id !== decision.approvalId
    ) {
      return { ok: false, reason: "unknown_or_used" };
    }
    if (entry.part.state !== "approval-requested") {
      // Already decided or executed on the server: the stored state wins.
      continue;
    }
    const createdAt = entry.createdAt ? new Date(entry.createdAt) : null;
    if (
      !createdAt ||
      Number.isNaN(createdAt.getTime()) ||
      now.getTime() - createdAt.getTime() > APPROVAL_TTL_MS
    ) {
      return { ok: false, reason: "expired" };
    }
    entry.part.state = "approval-responded";
    entry.part.approval = {
      id: decision.approvalId,
      approved: decision.approved,
      ...(decision.reason ? { reason: decision.reason } : {}),
    };
    appliedApprovalToolCallIds.push(decision.toolCallId);
  }

  const persistedIds = new Set(rows.map((row) => row.id));
  const userMessage = trailingNewUserMessage(client, persistedIds);
  if (appliedApprovalToolCallIds.length === 0 && !userMessage) {
    return { ok: false, reason: "no_decision" };
  }

  const messages = toUiMessages(rows);
  if (userMessage) messages.push(userMessage as unknown as M);
  return {
    ok: true,
    messages,
    decisions: appliedApprovalToolCallIds.length,
    appliedApprovalToolCallIds,
    newUserMessage: Boolean(userMessage),
  };
}
