const API = "/api/notifications/push";
export const PUSH_PREFERENCE = "zooka:reply-push";
const SCOPE = /^[\w-]{43}$/;

interface Binding {
  scope: string;
  publicKey: string;
  registration: ServiceWorkerRegistration;
}

interface Ticket {
  user: string;
  scope: string;
  ticket: string;
  expiresAt: number;
}

// Only the opaque consent scope persists. The endpoint stays in the browser's
// subscription store. Never place a ticket in chat history, a URL, or storage.
let current: Ticket | undefined;

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "PushManager" in window &&
    "Notification" in window &&
    "serviceWorker" in navigator
  );
}

export function pushConsent() {
  try {
    const value = localStorage.getItem(PUSH_PREFERENCE);
    return value && SCOPE.test(value) ? value : null;
  } catch {
    return null;
  }
}

async function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("push_timeout"));
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function binding(signal: AbortSignal): Promise<Binding | null> {
  const response = await fetch(API, {
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    return null;
  }
  const data = await response.json();
  if (
    data?.configured !== true ||
    typeof data.scope !== "string" ||
    !SCOPE.test(data.scope) ||
    typeof data.publicKey !== "string" ||
    !/^[\w-]{87}$/.test(data.publicKey)
  ) {
    return null;
  }
  const registration = await navigator.serviceWorker.ready;
  signal.throwIfAborted();
  if (!registration.pushManager) {
    return null;
  }
  return { publicKey: data.publicKey, scope: data.scope, registration };
}

function keyBytes(value: string) {
  const bytes = atob(`${value.replaceAll("-", "+").replaceAll("_", "/")}=`);
  const key = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    key[i] = bytes.charCodeAt(i);
  }
  return key;
}

// A subscription survives a VAPID rotation. Never claim that a different
// server key can send to it, or unsubscribe it without a user action.
function staleSubscription(subscription: PushSubscription, setup: Binding) {
  const stored = subscription.options?.applicationServerKey;
  if (!stored) {
    return false;
  }
  const expected = keyBytes(setup.publicKey);
  const actual = new Uint8Array(stored);
  return (
    expected.length !== actual.length ||
    actual.some((value, index) => value !== expected[index])
  );
}

async function issue(
  user: string,
  setup: Binding,
  subscription: PushSubscription,
  signal: AbortSignal
): Promise<Ticket> {
  signal.throwIfAborted();
  const { scope } = setup;
  if (staleSubscription(subscription, setup)) {
    throw new Error("push_key_changed");
  }
  const response = await fetch(API, {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope, endpoint: subscription.endpoint }),
    signal,
  });
  const data = response.ok ? await response.json() : null;
  signal.throwIfAborted();
  if (
    data?.scope !== scope ||
    typeof data.ticket !== "string" ||
    data.ticket.length > 3000 ||
    !/^v1(?:\.[A-Za-z0-9+/]+={0,2}){3}$/.test(data.ticket) ||
    !Number.isSafeInteger(data.expiresAt) ||
    data.expiresAt <= Date.now()
  ) {
    throw new Error("push_not_bound");
  }
  return { user, scope, ticket: data.ticket, expiresAt: data.expiresAt };
}

// The browser shares one endpoint between accounts. Never reuse it after a
// scope change or an incomplete unsubscribe: an earlier turn can still hold
// a valid ticket. Only an explicit Stop may release it for a new opt-in.
function needsSubscriptionReset(
  subscription: PushSubscription,
  setup: Binding
) {
  return (
    pushConsent() !== setup.scope || staleSubscription(subscription, setup)
  );
}

// Loading settings must never prompt, subscribe, or mint a ticket.
export async function inspectPush() {
  if (!pushSupported()) {
    return null;
  }
  return await withDeadline(async (signal) => {
    const setup = await binding(signal);
    if (!setup) {
      return null;
    }
    const subscription = await setup.registration.pushManager.getSubscription();
    const needsReset =
      !!subscription && needsSubscriptionReset(subscription, setup);
    return {
      setup,
      needsReset,
      enabled:
        !needsReset &&
        pushConsent() === setup.scope &&
        Notification.permission === "granted" &&
        !!subscription,
    };
  }, 5000);
}

// Only invoked directly by a user gesture. Keep requestPermission before any
// async setup so mobile browsers retain the user's activation.
export async function enableReplyPush(user: string, setup: Binding) {
  if (!user || !pushSupported() || Notification.permission === "denied") {
    throw new Error("push_unavailable");
  }
  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("push_not_allowed");
  }
  const manager = setup.registration.pushManager;
  const existing = await manager.getSubscription();
  if (existing && needsSubscriptionReset(existing, setup)) {
    throw new Error("push_reset_required");
  }
  const subscription =
    existing ??
    (await manager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(setup.publicKey),
    }));
  try {
    const next = await withDeadline(
      (signal) => issue(user, setup, subscription, signal),
      6000
    );
    localStorage.setItem(PUSH_PREFERENCE, setup.scope);
    current = next;
  } catch (error) {
    if (!existing) {
      await subscription.unsubscribe().catch(() => false);
    }
    throw error;
  }
}

// Remove consent first so other tabs stop attaching tickets immediately.
// A failed unsubscribe must remain visible and retryable.
export async function stopReplyPush() {
  current = undefined;
  localStorage.removeItem(PUSH_PREFERENCE);
  if (!pushSupported()) {
    return;
  }
  await withDeadline(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const subscription = await registration?.pushManager.getSubscription();
    if (
      subscription &&
      !(await subscription.unsubscribe()) &&
      (await registration?.pushManager.getSubscription())
    ) {
      throw new Error("push_unsubscribe_failed");
    }
    const shown = await registration?.getNotifications?.({
      tag: "zooka-reply",
    });
    for (const notification of shown ?? []) {
      notification.close();
    }
  }, 5000);
}

export async function replyPushHeaders(
  user: string | null
): Promise<Record<string, string>> {
  try {
    const scope = pushConsent();
    if (
      !user ||
      !scope ||
      !pushSupported() ||
      Notification.permission !== "granted"
    ) {
      return {};
    }
    if (
      !current ||
      current.user !== user ||
      current.scope !== scope ||
      current.expiresAt <= Date.now() + 300_000
    ) {
      const renewed = await withDeadline(async (signal) => {
        const setup = await binding(signal);
        if (setup?.scope !== scope || pushConsent() !== scope) {
          return null;
        }
        const subscription =
          await setup.registration.pushManager.getSubscription();
        if (!subscription || pushConsent() !== scope) {
          return null;
        }
        return await issue(user, setup, subscription, signal);
      }, 2000);
      if (!renewed) {
        return {};
      }
      current = renewed;
    }
    if (pushConsent() === scope) {
      return { "x-zooka-push": current.ticket };
    }
  } catch {
    // Optional delivery must never fail or retry a chat turn.
  }
  return {};
}
