import "server-only";

import { WebSocket } from "undici";
import {
  projectRealtimeProviderUsageEvent,
  type RealtimeProviderUsageEvent,
} from "./realtime-provider-usage";

const CONNECT_TIMEOUT_MS = 5000;
const CLOSE_GRACE_MS = 5000;
const MAX_EVENT_LENGTH = 256 * 1024;
const MAX_USAGE_EVENTS = 4096;
const CALL_ID = /^rtc_[A-Za-z0-9_-]{1,128}$/;

interface SidebandResult {
  /** A clean socket close alone does not prove the provider ended the call. */
  cleanClose: boolean;
  events: readonly RealtimeProviderUsageEvent[];
}

export interface RealtimeSideband {
  isOpen: () => boolean;
  close: () => void;
  result: Promise<SidebandResult>;
}

function connect(url: URL, apiKey: string) {
  return new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` } });
}

/**
 * Open the provider's authenticated server-side connection before releasing SDP.
 * Retain billing fields only. A local close, stream error, or capture limit
 * invalidates the evidence and the reservation must remain open.
 */
export async function openRealtimeSideband(
  callId: string,
  apiKey: string,
  remainingMs: number,
  connectSocket = connect
): Promise<RealtimeSideband> {
  if (
    !CALL_ID.test(callId) ||
    !apiKey ||
    !Number.isFinite(remainingMs) ||
    remainingMs <= 0
  ) {
    throw new Error("Invalid Realtime sideband request.");
  }
  const url = new URL("wss://api.openai.com/v1/realtime");
  url.searchParams.set("call_id", callId);
  const socket = connectSocket(url, apiKey);
  const events: RealtimeProviderUsageEvent[] = [];
  let opened = false;
  let finished = false;
  const ready = Promise.withResolvers<void>();
  const capture = Promise.withResolvers<SidebandResult>();

  const connectTimeout = setTimeout(
    () => stop(false),
    Math.min(CONNECT_TIMEOUT_MS, remainingMs)
  );
  const captureTimeout = setTimeout(
    () => stop(false),
    remainingMs + CLOSE_GRACE_MS
  );

  function stop(cleanClose: boolean) {
    if (finished) {
      return;
    }
    finished = true;
    clearTimeout(connectTimeout);
    clearTimeout(captureTimeout);
    if (!opened) {
      ready.reject(new Error("Realtime sideband did not open."));
    }
    capture.resolve({ cleanClose: opened && cleanClose, events });
    if (socket.readyState < WebSocket.CLOSING) {
      socket.close();
    }
  }

  socket.addEventListener(
    "open",
    () => {
      if (finished) {
        return;
      }
      opened = true;
      clearTimeout(connectTimeout);
      ready.resolve();
    },
    { once: true }
  );
  socket.addEventListener(
    "close",
    (event) => stop(event.wasClean && event.code === 1000),
    { once: true }
  );
  socket.addEventListener("error", () => stop(false), { once: true });
  socket.addEventListener("message", ({ data }) => {
    if (finished) {
      return;
    }
    if (!opened || typeof data !== "string" || data.length > MAX_EVENT_LENGTH) {
      stop(false);
      return;
    }
    try {
      const event: unknown = JSON.parse(data);
      if (
        event &&
        typeof event === "object" &&
        "type" in event &&
        event.type === "error"
      ) {
        stop(false);
        return;
      }
      const projected = projectRealtimeProviderUsageEvent(event);
      if (!projected) {
        return;
      }
      if (events.length >= MAX_USAGE_EVENTS) {
        stop(false);
        return;
      }
      events.push(projected);
    } catch {
      stop(false);
    }
  });

  await ready.promise;
  return {
    isOpen: () => !finished && socket.readyState === WebSocket.OPEN,
    close: () => stop(false),
    result: capture.promise,
  };
}
