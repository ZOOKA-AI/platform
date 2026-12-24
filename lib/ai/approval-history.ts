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

interface PersistedMessage {
  id: string;
  role: string;
  parts: unknown;
  createdAt: Date | string | null | undefined;
}

interface Decision {
  toolCallId: string;
  type: string;
  approvalId: string;
  approved: boolean;
  reason?: string;
}

export interface ApprovalClaim {
  messageId: string;
  expected: unknown[];
  claimed: unknown[];
  approved: boolean;
}

export type ApprovalRebuild<M> =
  | {
      ok: true;
      messages: M[];
      messagesForModel: M[];
      claim?: ApprovalClaim;
      decisions: number;
      newUserMessage: boolean;
    }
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
    if (!isRecord(message) || !Array.isArray(message.parts)) {
      continue;
    }
    for (const part of message.parts) {
      if (!isRecord(part) || part.state !== "approval-responded") {
        continue;
      }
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

// The SDK can execute approvals from the final tool block before provider
// middleware runs. Only this request's verified decisions may authorize work.
// Project the cloned rows before UI conversion so even a copying converter
// cannot break object identity checks. Retain original decisions for the UI.
function projectForModel(rows: PersistedMessage[], fresh: ReadonlySet<object>) {
  return rows.map((row) => {
    if (row.role !== "assistant" || !Array.isArray(row.parts)) {
      return row;
    }
    const parts = row.parts.map((part: unknown) => {
      if (
        !isRecord(part) ||
        fresh.has(part) ||
        typeof part.type !== "string" ||
        !(part.type.startsWith("tool-") || part.type === "dynamic-tool") ||
        !isRecord(part.approval) ||
        part.approval.approved !== true
      ) {
        return part;
      }
      if (part.state === "output-available" || part.state === "output-error") {
        // Keep the real call and result without resending the authorization.
        const { approval: _approval, ...completed } = part;
        return completed;
      }
      return {
        type: "text",
        text: "An earlier tool decision has no recorded outcome. Verify its status before repeating the action.",
      };
    });
    return { ...row, parts };
  });
}

// A resume can dispatch only the final assistant step. Claim its pending
// calls in one database write before the SDK runs. An interrupted dispatch
// must leave an unknown outcome, never a new executable approval.
function prepareClaim(
  last: PersistedMessage | undefined,
  original: PersistedMessage | undefined,
  fresh: ReadonlySet<object>
): ApprovalClaim | undefined {
  if (
    !last ||
    last.role !== "assistant" ||
    !Array.isArray(last.parts) ||
    !original ||
    !Array.isArray(original.parts) ||
    last.id !== original.id
  ) {
    return;
  }
  const boundary = last.parts.findLastIndex(
    (p: unknown) => isRecord(p) && p.type === "step-start"
  );
  let count = 0;
  let approved = false;
  let partial = false;
  const claimed = last.parts.map((part: unknown, index: number) => {
    if (index <= boundary || !isRecord(part)) {
      return part;
    }
    if (part.state === "approval-requested") {
      partial = true;
    }
    if (!fresh.has(part) || !isRecord(part.approval)) {
      return part;
    }
    count += 1;
    if (part.approval.approved !== true) {
      return { ...part, state: "output-denied" };
    }
    approved = true;
    return {
      ...part,
      state: "output-error",
      errorText:
        part.type === "tool-updateDocument"
          ? "document_edit_unverified"
          : "tool_action_unverified",
    };
  });
  if (partial || count !== fresh.size) {
    return;
  }
  return { messageId: last.id, expected: original.parts, claimed, approved };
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
  if (decisions === null) {
    return { ok: false, reason: "malformed" };
  }

  // Work on a deep copy: the persisted rows stay untouched.
  const rows = structuredClone([...persisted]) as PersistedMessage[];
  const stored = new Map<
    string,
    { part: Record<string, unknown>; createdAt: PersistedMessage["createdAt"] }
  >();
  // The SDK resolves these two IDs separately. Reject ambiguous bindings
  // when a decision would authorize a pending call.
  // Some models reuse a call ID on the next user turn. The approval ID
  // must still be unique, and a call within one turn must be unambiguous.
  const turnCalls = new Set<string>();
  const duplicateCalls = new Set<string>();
  const approvalIds = new Set<string>();
  const duplicateApprovals = new Set<string>();
  for (const row of rows) {
    if (row.role === "user") {
      turnCalls.clear();
    }
    if (row.role !== "assistant" || !Array.isArray(row.parts)) {
      continue;
    }
    for (const part of row.parts) {
      if (isRecord(part) && typeof part.toolCallId === "string") {
        if (turnCalls.has(part.toolCallId)) {
          duplicateCalls.add(part.toolCallId);
        } else {
          duplicateCalls.delete(part.toolCallId);
          turnCalls.add(part.toolCallId);
        }
        if (isRecord(part.approval) && typeof part.approval.id === "string") {
          const id = part.approval.id;
          if (approvalIds.has(id)) {
            duplicateApprovals.add(id);
          }
          approvalIds.add(id);
        }
        stored.set(part.toolCallId, { part, createdAt: row.createdAt });
      }
    }
  }

  const seen = new Set<string>();
  const fresh = new Set<object>();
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
    if (
      duplicateCalls.has(decision.toolCallId) ||
      duplicateApprovals.has(decision.approvalId)
    ) {
      return { ok: false, reason: "unknown_or_used" };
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
    fresh.add(entry.part);
  }

  const persistedIds = new Set(rows.map((row) => row.id));
  const userMessage = trailingNewUserMessage(client, persistedIds);
  if (fresh.size === 0 && !userMessage) {
    return { ok: false, reason: "no_decision" };
  }

  const claim =
    fresh.size > 0
      ? prepareClaim(rows.at(-1), persisted.at(-1), fresh)
      : undefined;
  if (fresh.size > 0 && (!claim || (userMessage && claim.approved))) {
    return { ok: false, reason: "unknown_or_used" };
  }
  // A local denial can accompany the next user message. Keep its terminal
  // result in context without resuming the old step or granting permission.
  const tail = rows.at(-1);
  if (userMessage && claim && tail) {
    tail.parts = claim.claimed;
  }
  const messagesForModel = toUiMessages(projectForModel(rows, fresh));
  const messages = toUiMessages(rows);
  if (userMessage) {
    messages.push(userMessage as unknown as M);
    messagesForModel.push(userMessage as unknown as M);
  }
  return {
    ok: true,
    messages,
    messagesForModel,
    ...(claim ? { claim } : {}),
    decisions: fresh.size,
    newUserMessage: Boolean(userMessage),
  };
}
