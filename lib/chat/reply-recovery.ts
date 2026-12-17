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

export async function pollSavedReply(input: {
  chatId: string;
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
  for (const delay of input.delays ?? RECOVERY_DELAYS_MS) {
    await sleep(delay);
    if (input.signal.aborted) {
      return null;
    }
    try {
      const response = await fetchImpl(
        `/api/chat/${encodeURIComponent(input.chatId)}/stream?recover=1`,
        {
          cache: "no-store",
          signal: input.signal,
        }
      );
      if (
        response.status === 401 ||
        response.status === 403 ||
        response.status === 404
      ) {
        return null;
      }
      if (!response.ok) {
        continue;
      }
      const body = (await response.json()) as {
        message?: RecoveredMessage | null;
      };
      const message = body.message;
      if (!message || message.role !== "assistant") {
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
  recovered: M
): M[] {
  let lastUser = -1;
  for (let index = current.length - 1; index >= 0; index -= 1) {
    if (current[index].role === "user") {
      lastUser = index;
      break;
    }
  }
  return [...current.slice(0, lastUser + 1), recovered];
}
