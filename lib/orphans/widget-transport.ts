// The Zekr parent authenticates its own user. No credentials cross the iframe boundary.
export type PublicOrphansBinding = {
  portalOrigin: string;
  platformOrigin: string;
} | null;
export function trustedOrphansParent(
  binding: PublicOrphansBinding
): string | null {
  if (
    !binding ||
    window.location.origin !== binding.platformOrigin ||
    window.parent === window ||
    !document.referrer
  ) {
    return null;
  }
  try {
    const origin = new URL(document.referrer).origin;
    return origin === binding.portalOrigin ? origin : null;
  } catch {
    return null;
  }
}

export function requestOrphans(
  body: unknown,
  consume: (event: unknown) => void,
  signal: AbortSignal,
  binding: PublicOrphansBinding
) {
  const origin = trustedOrphansParent(binding);
  if (!origin) {
    throw new Error("untrusted_parent");
  }
  const id = crypto.randomUUID();
  const parent = window.parent;
  return new Promise<void>((resolve, reject) => {
    let buffer = "";
    let received = 0;
    let done = false;
    const parseLine = (line: string) => {
      if (!line.trim()) {
        return;
      }
      if (done) {
        throw new Error("invalid_stream");
      }
      const event = JSON.parse(line);
      if (event?.type === "error") {
        throw new Error("unavailable");
      }
      consume(event);
      if (event.type === "done") {
        done = true;
      }
    };
    const stop = () => {
      window.removeEventListener("message", listen);
      signal.removeEventListener("abort", abort);
      clearTimeout(timeout);
    };
    const abort = () => {
      stop();
      parent.postMessage({ type: "zooka:orphans:cancel", id }, origin);
      reject(new Error("interrupted"));
    };
    const listen = (event: MessageEvent) => {
      if (
        event.source !== parent ||
        event.origin !== origin ||
        event.data?.id !== id
      ) {
        return;
      }
      try {
        if (
          event.data.type === "zooka:orphans:chunk" &&
          typeof event.data.chunk === "string"
        ) {
          received += event.data.chunk.length;
          if (received > 2 * 1024 * 1024) {
            throw new Error("response_too_large");
          }
          buffer += event.data.chunk;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            parseLine(line);
          }
        } else if (event.data.type === "zooka:orphans:response") {
          if (event.data.result !== "ok") {
            throw new Error(
              event.data.result === "sign_in" ? "sign_in" : "unavailable"
            );
          }
          parseLine(buffer);
          if (!done) {
            throw new Error("incomplete_stream");
          }
          stop();
          resolve();
        }
      } catch (error) {
        stop();
        parent.postMessage({ type: "zooka:orphans:cancel", id }, origin);
        reject(error);
      }
    };
    const timeout = window.setTimeout(abort, 65_000);
    window.addEventListener("message", listen);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) {
      abort();
    } else {
      parent.postMessage({ type: "zooka:orphans:request", id, body }, origin);
    }
  });
}
