import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enableReplyPush,
  inspectPush,
  replyPushHeaders,
  stopReplyPush,
} from "@/lib/notifications/push-client";

const scope = "a".repeat(43);
const other = "b".repeat(43);
const fakeTicket = "v1.ab+c.d/e=.fg==";
const endpoint = "https://push.example.invalid/test-only";
function environment() {
  const storage = new Map<string, string>();
  const unsubscribe = vi.fn(async () => true);
  const subscription = { endpoint, unsubscribe };
  const previous = vi.fn(async (): Promise<typeof subscription | null> => null);
  const subscribe = vi.fn(async () => subscription);
  const registration = {
    pushManager: { getSubscription: previous, subscribe },
  };
  const notification = {
    permission: "default",
    requestPermission: vi.fn(async () => {
      notification.permission = "granted";
      return "granted";
    }),
  };
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("window", {
    isSecureContext: true,
    PushManager: {},
    Notification: notification,
  });
  vi.stubGlobal("Notification", notification);
  vi.stubGlobal("navigator", {
    serviceWorker: {
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    },
  });
  const issued = { ticket: fakeTicket, scope, expiresAt: Date.now() + 600_000 };
  const config = { configured: true, scope, publicKey: "A".repeat(87) };
  const fetch = vi.fn(async (_path: string, init: RequestInit) =>
    Response.json(init.method === "POST" ? issued : config)
  );
  vi.stubGlobal("fetch", fetch);
  return {
    fetch,
    issued,
    config,
    storage,
    notification,
    subscription,
    subscribe,
    unsubscribe,
    previous,
  };
}

afterEach(async () => {
  await stopReplyPush().catch(() => undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("device opt-in", () => {
  it("never prompts on render or send, and only retains an opaque opt-in marker", async () => {
    const env = environment();
    expect(await replyPushHeaders("a")).toEqual({});
    expect(env.fetch).not.toHaveBeenCalled();
    const view = await inspectPush();
    expect(view?.enabled).toBe(false);
    expect(env.notification.requestPermission).not.toHaveBeenCalled();
    expect(env.subscribe).not.toHaveBeenCalled();
    if (!view) {
      throw new Error("mock setup missing");
    }
    await enableReplyPush("a", view.setup);
    expect(env.notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(env.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true })
    );
    expect(env.fetch.mock.calls[1][0]).toBe("/api/notifications/push");
    expect(JSON.parse(String(env.fetch.mock.calls[1][1].body))).toEqual({
      scope,
      endpoint,
    });
    expect([...env.storage.values()]).toEqual([scope]);
    expect(await replyPushHeaders("a")).toEqual({ "x-zooka-push": fakeTicket });
    expect(env.fetch).toHaveBeenCalledTimes(2);
    env.previous.mockResolvedValue(env.subscription);
    await stopReplyPush();
    expect(env.unsubscribe).toHaveBeenCalledTimes(1);
    expect(await replyPushHeaders("a")).toEqual({});
    expect(env.storage.size).toBe(0);
  });
  it("does not prompt or subscribe when unsupported, blocked or unconfigured", async () => {
    const env = environment();
    env.config.configured = false;
    expect(await inspectPush()).toBeNull();
    env.config.configured = true;
    const view = await inspectPush();
    if (!view) {
      throw new Error("mock setup missing");
    }
    env.notification.permission = "denied";
    await expect(enableReplyPush("a", view.setup)).rejects.toThrow();
    vi.stubGlobal("window", {});
    expect(await inspectPush()).toBeNull();
    expect(env.notification.requestPermission).not.toHaveBeenCalled();
    expect(env.subscribe).not.toHaveBeenCalled();
    expect(env.storage.size).toBe(0);
  });
  it("renews only a matching existing subscription with no fresh permission prompt", async () => {
    const env = environment();
    env.notification.permission = "granted";
    env.storage.set("zooka:reply-push", scope);
    env.previous.mockResolvedValue(env.subscription);
    env.config.scope = other;
    expect(await replyPushHeaders("other")).toEqual({});
    expect(env.fetch).toHaveBeenCalledTimes(1);
    env.config.scope = scope;
    expect(await replyPushHeaders("a")).toEqual({ "x-zooka-push": fakeTicket });
    expect(env.notification.requestPermission).not.toHaveBeenCalled();
    expect(env.subscribe).not.toHaveBeenCalled();
    env.storage.clear();
    expect(await replyPushHeaders("a")).toEqual({});
  });
  it("rolls back a new subscription if the server rejects an account switch", async () => {
    const env = environment();
    const view = await inspectPush();
    if (!view) {
      throw new Error("mock setup missing");
    }
    env.issued.scope = other;
    await expect(enableReplyPush("a", view.setup)).rejects.toThrow(
      "push_not_bound"
    );
    expect(env.storage.size).toBe(0);
    expect(env.unsubscribe).toHaveBeenCalledTimes(1);
  });
  it("requires Stop before another account can bind a shared subscription", async () => {
    const env = environment();
    env.notification.permission = "granted";
    env.storage.set("zooka:reply-push", scope);
    env.previous.mockResolvedValue(env.subscription);
    env.config.scope = other;
    const view = await inspectPush();
    expect(view).toMatchObject({ enabled: false, needsReset: true });
    if (!view) {
      throw new Error("mock setup missing");
    }
    await expect(enableReplyPush("b", view.setup)).rejects.toThrow(
      "push_reset_required"
    );
    expect(env.unsubscribe).not.toHaveBeenCalled();
    expect(env.subscribe).not.toHaveBeenCalled();
    expect(
      env.fetch.mock.calls.every(([, init]) => init.method !== "POST")
    ).toBe(true);
    expect(env.storage.get("zooka:reply-push")).toBe(scope);
    await stopReplyPush();
    expect(env.unsubscribe).toHaveBeenCalledOnce();
    env.previous.mockResolvedValue(null);
    env.issued.scope = other;
    await enableReplyPush("b", view.setup);
    expect(env.subscribe).toHaveBeenCalledOnce();
    expect(env.storage.get("zooka:reply-push")).toBe(other);
  });
  it("offers Stop again after a failed unsubscribe, even on a fresh settings load", async () => {
    const env = environment();
    env.notification.permission = "granted";
    env.storage.set("zooka:reply-push", scope);
    env.previous.mockResolvedValue(env.subscription);
    env.unsubscribe.mockResolvedValueOnce(false);
    expect(await inspectPush()).toMatchObject({ enabled: true });
    await expect(stopReplyPush()).rejects.toThrow("push_unsubscribe_failed");
    expect(await replyPushHeaders("a")).toEqual({});
    expect(await inspectPush()).toMatchObject({
      enabled: false,
      needsReset: true,
    });
    await stopReplyPush();
    expect(env.unsubscribe).toHaveBeenCalledTimes(2);
    env.previous.mockResolvedValue(null);
    expect(await inspectPush()).toMatchObject({
      enabled: false,
      needsReset: false,
    });
  });
  it("refuses stale subscriptions after a key rotation until an explicit stop", async () => {
    const env = environment();
    env.notification.permission = "granted";
    env.storage.set("zooka:reply-push", scope);
    const stale = {
      ...env.subscription,
      options: { applicationServerKey: new Uint8Array([9, 7, 3]).buffer },
    };
    env.previous.mockResolvedValue(stale);
    expect(await inspectPush()).toMatchObject({
      enabled: false,
      needsReset: true,
    });
    expect(await replyPushHeaders("a")).toEqual({});
    expect(env.unsubscribe).not.toHaveBeenCalled();
    expect(
      env.fetch.mock.calls.every(([, init]) => init.method !== "POST")
    ).toBe(true);
    await stopReplyPush();
    expect(env.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("never blocks the chat on a stalled ticket refresh", async () => {
    vi.useFakeTimers();
    const env = environment();
    env.storage.set("zooka:reply-push", scope);
    env.notification.permission = "granted";
    env.fetch.mockImplementationOnce(
      () => new Promise<Response>(() => undefined)
    );
    const pending = replyPushHeaders("a");
    await vi.advanceTimersByTimeAsync(2001);
    expect(await pending).toEqual({});
  });
});

describe("generic service worker receipt", () => {
  it.each([true, false])(
    "shows a single fixed-tag alert with no payload or user data, focused=%s",
    async (focused) => {
      const listeners = new Map<string, (event: unknown) => void>();
      const showNotification = vi.fn();
      const openWindow = vi.fn();
      const focus = vi.fn();
      const windows = focused
        ? [
            {
              focused,
              visibilityState: "visible",
              url: "https://preview.invalid/chat/private",
              focus,
            },
          ]
        : [];
      runInNewContext(readFileSync("public/sw.js", "utf8"), {
        self: {
          location: { origin: "https://preview.invalid" },
          navigator: { language: "ar-AE" },
          registration: { showNotification },
          clients: { matchAll: async () => windows, openWindow },
          addEventListener: (
            name: string,
            listener: (event: unknown) => void
          ) => listeners.set(name, listener),
        },
        URL,
        caches: { keys: async () => [] },
      });
      const work: Promise<unknown>[] = [];
      const waitUntil = (p: Promise<unknown>) => work.push(p);
      const data = { text: vi.fn(() => "private") };
      listeners.get("push")?.({ data, waitUntil });
      await Promise.all(work);
      expect(showNotification).toHaveBeenCalledTimes(1);
      expect(showNotification).toHaveBeenCalledWith(
        "ZOOKA",
        expect.objectContaining({
          tag: "zooka-reply",
          silent: focused,
          renotify: false,
          body: expect.stringContaining("الرد"),
        })
      );
      expect(data.text).not.toHaveBeenCalled();
      expect(JSON.stringify(showNotification.mock.calls)).not.toContain(
        "private"
      );
      listeners.get("notificationclick")?.({
        notification: {
          tag: "zooka-reply",
          close: vi.fn(),
          data: { url: "https://example.invalid/private" },
        },
        waitUntil,
      });
      await Promise.all(work);
      if (focused) {
        expect(focus).toHaveBeenCalledTimes(1);
        expect(openWindow).not.toHaveBeenCalled();
      } else {
        expect(openWindow).toHaveBeenCalledWith("/workspace/home");
      }
    }
  );
});
