/**
 * The request a user was making when a connector needed (re)connecting, kept across the provider's
 * consent screen so the chat can resume it on return (?connected=<provider>), after a live check
 * shows the connection works. Browser storage only, best effort, never sent anywhere by itself.
 */
const LAST = "zooka:last-message:";
const PENDING = "zooka:pending-task:";
export const PENDING_TASK_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_TEXT = 4000;

export interface PendingTask {
  chatId: string;
  /** The shared OAuth callback ID. */
  provider: string;
  /** The product whose live read must pass before resumption. */
  requestedProvider: string;
  /** Identifies this send, even when a newer request contains identical text. */
  messageRevision: string;
  text: string;
  at: number;
}

interface LastUserMessage {
  version: 1;
  text: string;
  revision: string;
  messageId: string | null;
}

function lastUserMessage(raw: string | null): LastUserMessage | null {
  if (!raw) {
    return null;
  }
  try {
    const value = JSON.parse(raw) as Partial<LastUserMessage> | null;
    if (
      value?.version !== 1 ||
      typeof value.text !== "string" ||
      !value.text.trim() ||
      typeof value.revision !== "string" ||
      !value.revision ||
      (value.messageId !== null && typeof value.messageId !== "string")
    ) {
      return null;
    }
    return value as LastUserMessage;
  } catch {
    // Legacy plain text cannot identify a particular send and must not enable auto-replay.
    return null;
  }
}

/**
 * The provider name the consent flow reports on return. Gmail, Drive and Calendar share one Google
 * connection, which older callbacks identify as google_drive.
 */
export function connectFlowProvider(provider: string): string {
  return provider === "gmail" || provider === "google_calendar"
    ? "google_drive"
    : provider;
}

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Imported source is never a resumable connector instruction. */
export function clearConnectorDraft(chatId: string) {
  try {
    const storage = store();
    storage?.removeItem(LAST + chatId);
    storage?.removeItem(PENDING + chatId);
  } catch {
    // The current message must stay out of storage even if it is unavailable.
  }
}

/** A stable message id makes repeated saves idempotent; callers without one represent a new send. */
export function rememberLastUserMessage(
  chatId: string,
  text: string,
  messageId?: string
): void {
  const s = store();
  if (!s) {
    return;
  }
  try {
    // A file-only request replaces the previous request without creating text to replay.
    if (!text.trim()) {
      s.removeItem(LAST + chatId);
      s.removeItem(PENDING + chatId);
      return;
    }
    const previous = lastUserMessage(s.getItem(LAST + chatId));
    const boundedText = text.slice(0, MAX_TEXT);
    const identity = messageId?.trim() || null;
    if (
      identity &&
      previous?.messageId === identity &&
      previous.text === boundedText
    ) {
      return;
    }
    const message: LastUserMessage = {
      version: 1,
      text: boundedText,
      revision: crypto.randomUUID(),
      messageId: identity,
    };
    s.setItem(LAST + chatId, JSON.stringify(message));
  } catch {
    // A failed save must not leave an older request eligible for replay.
    try {
      s.removeItem(LAST + chatId);
    } catch {
      /* storage blocked */
    }
  }
}

/** An explicit send, edit or retry supersedes even an identical earlier request. */
export function supersedePendingTask(chatId: string): void {
  const s = store();
  if (!s) {
    return;
  }
  try {
    s.removeItem(PENDING + chatId);
    const message = lastUserMessage(s.getItem(LAST + chatId));
    if (message) {
      // Keep the current text for a later repair; invalidate an already-running probe by identity.
      s.setItem(
        LAST + chatId,
        JSON.stringify({ ...message, revision: crypto.randomUUID() })
      );
    }
  } catch {
    try {
      s.removeItem(LAST + chatId);
    } catch {
      /* storage blocked */
    }
  }
}

/** Called just before leaving for a provider's consent screen. */
export function savePendingTask(
  chatId: string,
  provider: string,
  now = Date.now()
): PendingTask | null {
  const s = store();
  if (!s) {
    return null;
  }
  try {
    const message = lastUserMessage(s.getItem(LAST + chatId));
    if (!message) {
      return null;
    }
    const task: PendingTask = {
      chatId,
      provider: connectFlowProvider(provider),
      requestedProvider: provider,
      messageRevision: message.revision,
      text: message.text,
      at: now,
    };
    s.setItem(PENDING + chatId, JSON.stringify(task));
    return task;
  } catch {
    return null;
  }
}

/** On return: the task for this chat and provider, once, and only while it is recent. */
export function takePendingTask(
  chatId: string,
  provider: string,
  now = Date.now(),
  grantedGoogleProducts: string[] | null = null
): PendingTask | null {
  const s = store();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getItem(PENDING + chatId);
    if (!raw) {
      return null;
    }
    const task = JSON.parse(raw) as Partial<PendingTask> | null;
    if (
      !task ||
      typeof task !== "object" ||
      task.chatId !== chatId ||
      task.provider !== connectFlowProvider(provider)
    ) {
      return null;
    }
    if (
      typeof task.at !== "number" ||
      !Number.isFinite(task.at) ||
      typeof task.text !== "string" ||
      !task.text.trim()
    ) {
      return null;
    }
    // Existing pending records have no send identity. Verify the connection, but never replay them.
    if (typeof task.messageRevision !== "string" || !task.messageRevision) {
      s.removeItem(PENDING + chatId);
      return null;
    }
    const age = now - task.at;
    if (age < 0 || age > PENDING_TASK_MAX_AGE_MS) {
      s.removeItem(PENDING + chatId);
      return null;
    }
    // Older Google tasks kept only the shared callback ID, so their product cannot be verified.
    const requestedProvider =
      task.requestedProvider ??
      (task.provider === "google_drive" ? null : task.provider);
    if (
      typeof requestedProvider !== "string" ||
      connectFlowProvider(requestedProvider) !== task.provider
    ) {
      return null;
    }
    if (grantedGoogleProducts !== null && task.provider === "google_drive") {
      if (!grantedGoogleProducts.includes(requestedProvider)) {
        return null;
      }
    } else if (provider !== "google_drive" && requestedProvider !== provider) {
      return null;
    }
    s.removeItem(PENDING + chatId);
    return {
      chatId,
      provider: task.provider,
      requestedProvider,
      messageRevision: task.messageRevision,
      text: task.text,
      at: task.at,
    };
  } catch {
    return null;
  }
}

/** Put a task back when the connection did not verify, so a repair can still resume it. */
export function restorePendingTask(task: PendingTask): void {
  const s = store();
  if (!s) {
    return;
  }
  try {
    // A newer flow may already have consumed its pending record for another probe.
    // Check the message identity as well as the empty slot before restoring this task.
    if (canResumeTask(task)) {
      s.setItem(PENDING + task.chatId, JSON.stringify(task));
    }
  } catch {
    // ignore
  }
}

/** A slow probe must not resend a request that the user has already replaced. */
function canResumeTask(task: PendingTask): boolean {
  const s = store();
  if (!s) {
    return false;
  }
  try {
    const age = Date.now() - task.at;
    const last = lastUserMessage(s.getItem(`${LAST}${task.chatId}`));
    return (
      age >= 0 &&
      age <= PENDING_TASK_MAX_AGE_MS &&
      s.getItem(`${PENDING}${task.chatId}`) === null &&
      last?.revision === task.messageRevision &&
      last.text === task.text
    );
  } catch {
    return false;
  }
}

/** Verify the actual requested product before the chat resends a task after OAuth. */
export async function checkReturningConnection(
  chatId: string,
  callbackProvider: string,
  googleProducts?: string | null
) {
  // Callback parameters identify candidate products. Only the matching live
  // product read below can authorize resuming a still-current request.
  const granted =
    googleProducts == null
      ? null
      : googleProducts
          .split(",")
          .filter((id) =>
            ["google_drive", "gmail", "google_calendar"].includes(id)
          );
  const task = takePendingTask(chatId, callbackProvider, Date.now(), granted);
  const provider = task?.requestedProvider ?? callbackProvider;
  let state: string | null = null;
  let httpStatus: number | null = null;
  try {
    const response = await fetch(
      `/api/integrations/${encodeURIComponent(provider)}/probe`,
      {
        method: "POST",
        cache: "no-store",
      }
    );
    const result = (await response.json()) as {
      providerId?: string;
      state?: string;
      ok?: boolean;
      httpStatus?: number | null;
    } | null;
    if (result?.providerId === provider) {
      state = result.state ?? null;
      httpStatus = result.httpStatus ?? null;
      if (response.ok && result.ok === true && state === "VERIFIED") {
        return {
          verified: true,
          provider,
          task: task && canResumeTask(task) ? task : null,
          state,
          httpStatus,
        };
      }
    }
  } catch {
    // A failed or unreadable probe keeps the task available for a later repair.
  }
  if (task) {
    restorePendingTask(task);
  }
  return { verified: false, provider, task: null, state, httpStatus };
}
