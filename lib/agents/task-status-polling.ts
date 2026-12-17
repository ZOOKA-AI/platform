/** Client-only, bounded reads of task state. A failed read is not a failed task. */
export const TASK_STATUS_TIMEOUT_MS = 10_000;
const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

export class TaskStatusHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Task status HTTP ${status}`);
    this.status = status;
  }
}

export type TaskStatusPollState<T> =
  | { kind: "loading" }
  | { kind: "ready"; value: T }
  | { kind: "retrying"; delayMs: number }
  | { kind: "unavailable" };

export function taskStatusRetryDelayMs(
  httpStatus: number | undefined,
  consecutiveFailures: number
): number | null {
  if (
    httpStatus !== undefined &&
    httpStatus !== 408 &&
    httpStatus !== 429 &&
    (httpStatus < 500 || httpStatus > 599)
  ) {
    return null;
  }
  return RETRY_DELAYS_MS[consecutiveFailures - 1] ?? null;
}

/** No overlapping requests, finite retry budget, and cancellation on unmount. */
export function startTaskStatusPolling<T>(options: {
  load: (signal: AbortSignal) => Promise<T>;
  nextDelay: (value: T) => number | null;
  onState: (state: TaskStatusPollState<T>) => void;
}): () => void {
  let stopped = false;
  let failures = 0;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;

  function schedule(delay: number) {
    if (!stopped) {
      scheduled = setTimeout(() => {
        poll();
      }, delay);
    }
  }

  async function poll() {
    if (stopped) {
      return;
    }
    const request = new AbortController();
    controller = request;
    try {
      const timeout = new Promise<never>((_, reject) => {
        deadline = setTimeout(() => {
          reject(new Error("Task status read timed out"));
          request.abort();
        }, TASK_STATUS_TIMEOUT_MS);
      });
      const value = await Promise.race([timeout, options.load(request.signal)]);
      if (stopped) {
        return;
      }
      const delay = options.nextDelay(value);
      failures = 0;
      options.onState({ kind: "ready", value });
      if (delay !== null) {
        schedule(delay);
      }
    } catch (error) {
      if (stopped) {
        return;
      }
      failures += 1;
      const status =
        error instanceof TaskStatusHttpError ? error.status : undefined;
      const delay = taskStatusRetryDelayMs(status, failures);
      options.onState(
        delay === null
          ? { kind: "unavailable" }
          : { kind: "retrying", delayMs: delay }
      );
      if (delay !== null) {
        schedule(delay);
      }
    } finally {
      clearTimeout(deadline);
      deadline = undefined;
      controller = undefined;
    }
  }

  options.onState({ kind: "loading" });
  poll();
  return () => {
    stopped = true;
    clearTimeout(scheduled);
    clearTimeout(deadline);
    controller?.abort();
  };
}
