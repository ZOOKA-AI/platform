/**
 * The request a user was making when a connector needed (re)connecting, kept across the provider's
 * consent screen so the chat can resume it on return (?connected=<provider>), after a live check
 * shows the connection works. Browser storage only, best effort, never sent anywhere by itself.
 */
const LAST = "zooka:last-message:";
const PENDING = "zooka:pending-task:";
export const PENDING_TASK_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_TEXT = 4000;

export type PendingTask = {
  chatId: string;
  /** The shared OAuth callback ID. */
  provider: string;
  /** The product whose live read must pass before resumption. */
  requestedProvider: string;
  text: string;
  at: number;
};

/**
 * The provider name the consent flow reports on return. Gmail, Drive and Calendar share one Google
 * connection, whose callback always answers ?connected=google_drive.
 */
export function connectFlowProvider(provider: string): string {
  return provider === "gmail" || provider === "google_calendar" ? "google_drive" : provider;
}

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Called on every user send: the latest request in this chat. */
export function rememberLastUserMessage(chatId: string, text: string): void {
  const s = store();
  if (!s || !text.trim()) return;
  try {
    s.setItem(LAST + chatId, text.slice(0, MAX_TEXT));
  } catch {
    // storage full or blocked: resuming is a convenience
  }
}

/** Called just before leaving for a provider's consent screen. */
export function savePendingTask(chatId: string, provider: string, now = Date.now()): PendingTask | null {
  const s = store();
  if (!s) return null;
  try {
    const text = s.getItem(LAST + chatId);
    if (!text) return null;
    const task: PendingTask = {
      chatId, provider: connectFlowProvider(provider), requestedProvider: provider, text, at: now,
    };
    s.setItem(PENDING + chatId, JSON.stringify(task));
    return task;
  } catch {
    return null;
  }
}

/** On return: the task for this chat and provider, once, and only while it is recent. */
export function takePendingTask(chatId: string, provider: string, now = Date.now()): PendingTask | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(PENDING + chatId);
    if (!raw) return null;
    const task = JSON.parse(raw) as Omit<PendingTask, "requestedProvider"> & { requestedProvider?: string };
    if (task.chatId !== chatId || task.provider !== connectFlowProvider(provider)) return null;
    s.removeItem(PENDING + chatId);
    if (now - task.at > PENDING_TASK_MAX_AGE_MS) return null;
    // Older Google tasks kept only the shared callback ID, so their product cannot be verified.
    const requestedProvider = task.requestedProvider ?? (task.provider === "google_drive" ? null : task.provider);
    if (!requestedProvider || connectFlowProvider(requestedProvider) !== task.provider) return null;
    return { ...task, requestedProvider };
  } catch {
    return null;
  }
}

/** Put a task back when the connection did not verify, so a repair can still resume it. */
export function restorePendingTask(task: PendingTask): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(PENDING + task.chatId, JSON.stringify(task));
  } catch {
    // ignore
  }
}

/** Verify the actual requested product before the chat resends a task after OAuth. */
export async function checkReturningConnection(chatId: string, callbackProvider: string) {
  const task = takePendingTask(chatId, callbackProvider);
  const provider = task?.requestedProvider ?? callbackProvider;
  let state: string | null = null;
  let httpStatus: number | null = null;
  try {
    const response = await fetch(`/api/integrations/${encodeURIComponent(provider)}/probe`, {
      method: "POST", cache: "no-store",
    });
    const result = await response.json() as {
      providerId?: string; state?: string; ok?: boolean; httpStatus?: number | null;
    } | null;
    if (result?.providerId === provider) {
      state = result.state ?? null;
      httpStatus = result.httpStatus ?? null;
      if (response.ok && result.ok && state === "VERIFIED") {
        return { verified: true, provider, task, state, httpStatus };
      }
    }
  } catch {
    // A failed or unreadable probe keeps the task available for a later repair.
  }
  if (task) restorePendingTask(task);
  return { verified: false, provider, task: null, state, httpStatus };
}
