/** Bound connector UI reads, including response-body reads and cancelled panels. */
export const CONNECTOR_REQUEST_TIMEOUT_MS = 15_000;

export async function requestConnectorJson<T>(
  url: string,
  init: RequestInit,
  parentSignal: AbortSignal,
  timeoutMs = CONNECTOR_REQUEST_TIMEOUT_MS
): Promise<{ ok: boolean; status: number; body: T | null }> {
  const controller = new AbortController();
  const cancel = () => controller.abort(parentSignal.reason);
  let rejectAbort: (reason?: unknown) => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  const onAbort = () => rejectAbort(controller.signal.reason);
  controller.signal.addEventListener("abort", onAbort, { once: true });
  parentSignal.addEventListener("abort", cancel, { once: true });
  if (parentSignal.aborted) {
    cancel();
  }
  const timer = setTimeout(
    () =>
      controller.abort(
        new DOMException("Connection check timed out", "TimeoutError")
      ),
    timeoutMs
  );

  try {
    const read = async () => {
      controller.signal.throwIfAborted();
      const response = await fetch(url, { ...init, signal: controller.signal });
      const body = (await response.json().catch(() => null)) as T | null;
      controller.signal.throwIfAborted();
      return { ok: response.ok, status: response.status, body };
    };
    return await Promise.race([read(), aborted]);
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", cancel);
    controller.signal.removeEventListener("abort", onAbort);
  }
}

/** At most three live checks; leaving the panel stops dispatching queued work. */
export async function runConnectionChecks(
  providers: readonly string[],
  check: (provider: string, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal
): Promise<void> {
  let index = 0;
  const worker = async () => {
    while (!signal.aborted && index < providers.length) {
      await check(providers[index++], signal);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(3, providers.length) }, worker)
  );
}
