/**
 * After a dropped or failed stream, ask the server for the reply it saved instead of leaving the
 * partial text and a retry button. The server keeps generating after the client disconnects and
 * saves the reply when it ends; this polls the owner-scoped recovery route a bounded number of
 * times and never re-sends the request (no duplicate POST, no extra model call or charge).
 */

export interface RecoveredMessage {
  id: string;
  role: string;
  parts: unknown[];
  metadata?: { createdAt?: string };
}

/** Total wait just above the route budget (300 s), in widening steps. */
export const RECOVERY_DELAYS_MS = [
  2000, 3000, 5000, 5000, 10_000, 15_000, 20_000, 30_000, 30_000, 60_000,
  60_000, 70_000,
];

export function waitingApprovalIds(
  parts: unknown[],
  state = "approval-requested"
): string[] {
  return parts.flatMap((part) => {
    if (
      !part ||
      typeof part !== "object" ||
      !("state" in part) ||
      !("approval" in part)
    ) {
      return [];
    }
    // A claim atomically replaces a pending tool decision with a
    // non-replayable placeholder until its final execution receipt arrives.
    const claimed =
      state === "approval-requested" &&
      part.state === "output-error" &&
      "type" in part &&
      typeof part.type === "string" &&
      part.type.startsWith("tool-") &&
      "errorText" in part &&
      (part.errorText === "tool_action_unverified" ||
        (part.type === "tool-updateDocument" &&
          part.errorText === "document_edit_unverified"));
    if (part.state !== state && !claimed) {
      return [];
    }
    const approval = part.approval;
    return approval &&
      typeof approval === "object" &&
      "id" in approval &&
      typeof approval.id === "string"
      ? [approval.id]
      : [];
  });
}

export async function pollSavedReply(input: {
  chatId: string;
  turnId?: string;
  pendingApprovalIds?: string[];
  /** Only a reply saved at or after this time answers the interrupted turn. */
  notBefore: number;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  delays?: number[];
}): Promise<RecoveredMessage | null> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const sleep =
    input.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const params = new URLSearchParams({ recover: "1" });
  if (input.turnId) {
    params.set("turnId", input.turnId);
  }
  for (const delay of input.delays ?? RECOVERY_DELAYS_MS) {
    await sleep(delay);
    if (input.signal.aborted) {
      return null;
    }
    try {
      const response = await fetchImpl(
        `/api/chat/${encodeURIComponent(input.chatId)}/stream?${params}`,
        {
          method: "GET",
          cache: "no-store",
          signal: AbortSignal.any([input.signal, AbortSignal.timeout(10_000)]),
        }
      );
      if (
        response.status === 400 ||
        response.status === 401 ||
        response.status === 403 ||
        response.status === 404 ||
        response.status === 409
      ) {
        return null;
      }
      if (!response.ok) {
        continue;
      }
      const body = (await response.json()) as {
        message?: RecoveredMessage | null;
        turnId?: string;
      };
      const message = body.message;
      if (input.signal.aborted) {
        return null;
      }
      if (
        !message ||
        message.role !== "assistant" ||
        !message.id ||
        !Array.isArray(message.parts)
      ) {
        continue;
      }
      if (
        input.pendingApprovalIds?.length &&
        waitingApprovalIds(message.parts).some((id) =>
          input.pendingApprovalIds?.includes(id)
        )
      ) {
        // A still-pending approval is the old snapshot, not proof of execution.
        continue;
      }
      if (input.turnId) {
        if (body.turnId === input.turnId) {
          return message;
        }
        continue;
      }
      const createdAt = Date.parse(message.metadata?.createdAt ?? "");
      // Clock skew allowance: the server stamps the row, the client the send.
      if (Number.isFinite(createdAt) && createdAt + 30_000 < input.notBefore) {
        continue;
      }
      return message;
    } catch {
      if (input.signal.aborted) {
        return null;
      }
    }
  }
  return null;
}

/** Replaces whatever followed the last user message (a partial reply) with the saved reply. */
export function placeRecoveredReply<M extends { id: string; role: string }>(
  current: M[],
  recovered: M,
  turnId?: string
): M[] {
  let lastUser = -1;
  for (let index = current.length - 1; index >= 0; index -= 1) {
    if (current[index].role === "user") {
      lastUser = index;
      break;
    }
  }
  if (lastUser < 0 || (turnId && current[lastUser].id !== turnId)) {
    return current;
  }
  return [...current.slice(0, lastUser + 1), recovered];
}
