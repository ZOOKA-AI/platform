/**
 * The Agent mode toggle used to live only in component state, so it reset to off on every page
 * load and every return to a chat (production 2026-11-29: switched on at 07:03, off again at 07:05
 * after a visit to /settings/integrations, and every connector tool vanished from the next reply).
 *
 * The user's own choice is remembered per user and per chat, with that user's last choice as the
 * default for a new chat. Keys carry the user id, so on a shared browser one account never
 * inherits another's choice; without a known user nothing is read or written. Storage is per browser and best effort: any failure just means "not remembered". Whether
 * Agent mode may actually be used is still decided by the server on every request.
 */
const PREFIX = "zooka:agent-mode:";

export function agentModeKeys(userId: string, chatId: string) {
  return {
    chat: `${PREFIX}${userId}:${chatId}`,
    last: `${PREFIX}${userId}:last`,
  };
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readAgentModePreference(
  userId: string | null | undefined,
  chatId: string
): boolean | null {
  const store = storage();
  if (!store || !userId) {
    return null;
  }
  try {
    const keys = agentModeKeys(userId, chatId);
    const value = store.getItem(keys.chat) ?? store.getItem(keys.last);
    return value === "on" ? true : value === "off" ? false : null;
  } catch {
    return null;
  }
}

export function writeAgentModePreference(
  userId: string | null | undefined,
  chatId: string,
  on: boolean
): void {
  const store = storage();
  if (!store || !userId) {
    return;
  }
  try {
    const keys = agentModeKeys(userId, chatId);
    store.setItem(keys.chat, on ? "on" : "off");
    store.setItem(keys.last, on ? "on" : "off");
  } catch {
    // Quota or privacy mode: the toggle still works for this page.
  }
}
