/**
 * The bridge to the ZOOKA-AI Android app (mobile/android).
 *
 * Android browsers cannot capture the screen, so the app does it natively: the page mints a
 * single-room token with the member's own session and posts it to the app, which joins the same room
 * as a second participant and publishes only the screen. The app injects `window.ZookaNative` as a
 * WebMessageListener scoped by the WebView to https://zooka-ai.com, so the object only exists inside
 * the app, on this site.
 */

export const ANDROID_APP_URL =
  "https://github.com/ZOOKA-AI/platform/releases/download/android-latest/zooka-live.apk";

export type NativeMessage =
  | {
      type: "hello";
      screen: boolean;
      screenDocument?: string;
      version?: string;
      deviceCheck?: true;
    }
  | {
      type: "screen";
      requestId?: string;
      state: "started" | "stopped" | "error";
      reason?: string;
      message?: string;
    };

interface NativeEvent {
  data: unknown;
}

export interface NativePort {
  postMessage(data: string): void;
  onmessage?: ((event: NativeEvent) => void) | null;
  addEventListener?: (
    type: "message",
    listener: (event: NativeEvent) => void
  ) => void;
  removeEventListener?: (
    type: "message",
    listener: (event: NativeEvent) => void
  ) => void;
}

export function getNativePort(
  win: { ZookaNative?: unknown } | undefined
): NativePort | null {
  const candidate = win?.ZookaNative as Partial<NativePort> | undefined;
  return candidate && typeof candidate.postMessage === "function"
    ? (candidate as NativePort)
    : null;
}

export function parseNativeMessage(data: unknown): NativeMessage | null {
  let value: unknown = data;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") {
    return null;
  }
  const message = value as Record<string, unknown>;
  if (message.type === "hello") {
    return {
      type: "hello",
      screen: message.screen === true,
      ...(typeof message.screenDocument === "string"
        ? { screenDocument: message.screenDocument }
        : {}),
      ...(message.deviceCheck === true ? { deviceCheck: true as const } : {}),
      ...(typeof message.version === "string"
        ? { version: message.version }
        : {}),
    };
  }
  if (
    message.type === "screen" &&
    (message.state === "started" ||
      message.state === "stopped" ||
      message.state === "error")
  ) {
    return {
      type: "screen",
      state: message.state,
      ...(typeof message.requestId === "string"
        ? { requestId: message.requestId }
        : {}),
      ...(typeof message.reason === "string" ? { reason: message.reason } : {}),
      ...(typeof message.message === "string"
        ? { message: message.message }
        : {}),
    };
  }
  return null;
}

export interface NativeScreenBridge {
  hello(): void;
  start(url: string, token: string, requestId: string): void;
  stop(requestId: string): void;
  dispose(): void;
}

export function createNativeScreenBridge(
  port: NativePort,
  onMessage: (message: NativeMessage) => void
): NativeScreenBridge {
  const listener = (event: NativeEvent) => {
    const message = parseNativeMessage(event.data);
    if (message) {
      onMessage(message);
    }
  };
  if (typeof port.addEventListener === "function") {
    port.addEventListener("message", listener);
  } else {
    port.onmessage = listener;
  }
  const post = (payload: Record<string, string>) =>
    port.postMessage(JSON.stringify(payload));
  return {
    hello: () => post({ type: "hello" }),
    start: (url, token, requestId) =>
      post({ type: "screen:start", url, token, requestId }),
    stop: (requestId) => post({ type: "screen:stop", requestId }),
    dispose: () => {
      if (typeof port.removeEventListener === "function") {
        port.removeEventListener("message", listener);
      } else if (port.onmessage === listener) {
        port.onmessage = null;
      }
    },
  };
}

export type NativeScreenState = "idle" | "starting" | "active";

// Shared by every console mounted in this document, including client-side room changes.
let nextRequest = 0;

/** A console owns one room. Only Android's reply to its current request can enable stop. */
export function createNativeScreenSession(
  port: NativePort,
  onMessage: (message: NativeMessage) => void,
  onState: (state: NativeScreenState) => void
) {
  let documentId: string | undefined;
  let current: string | undefined;
  let sent = false;
  let stopping = false;
  let disposed = false;
  let state: NativeScreenState = "idle";

  function transition(next: NativeScreenState) {
    if (next === "idle") {
      current = undefined;
      sent = false;
      stopping = false;
    }
    if (next !== state) {
      state = next;
      onState(next);
    }
  }

  const bridge = createNativeScreenBridge(port, (message) => {
    if (message.type === "hello") {
      if (documentId !== message.screenDocument) {
        transition("idle");
        documentId = message.screenDocument;
      }
      // Older apps cannot bind a reply to this document and room.
      onMessage({ ...message, screen: message.screen && Boolean(documentId) });
      return;
    }
    if (!sent || !current || message.requestId !== current) {
      return;
    }
    if (message.state === "stopped") {
      transition("idle");
    } else if (stopping) {
      return;
    } else if (message.state === "started") {
      transition("active");
    } else if (state !== "active") {
      transition("idle");
    }
    onMessage(message);
  });

  function stop() {
    if (!current || stopping) {
      return;
    }
    if (!sent) {
      // No Android work exists yet. A delayed token no longer owns this request.
      transition("idle");
      return;
    }
    stopping = true;
    try {
      bridge.stop(current);
    } catch (error) {
      stopping = false;
      throw error;
    }
  }

  return {
    hello: bridge.hello,
    async start(load: () => Promise<{ url: string; token: string }>) {
      if (disposed || !documentId || current) {
        return;
      }
      const request = `${documentId}:${++nextRequest}`;
      current = request;
      transition("starting");
      try {
        const target = await load();
        if (current === request) {
          sent = true;
          bridge.start(target.url, target.token, request);
        }
      } catch (error) {
        if (current === request) {
          transition("idle");
          throw error;
        }
      }
    },
    stop,
    dispose() {
      disposed = true;
      try {
        if (sent) {
          stop();
        }
      } finally {
        current = undefined;
        bridge.dispose();
      }
    },
  };
}
