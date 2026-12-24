import { afterEach, describe, expect, test, vi } from "vitest";

import {
  startTaskStatusPolling,
  TASK_STATUS_TIMEOUT_MS,
  TaskStatusHttpError,
  type TaskStatusPollState,
  taskStatusRetryDelayMs,
} from "@/lib/agents/task-status-polling";

const stops: Array<() => void> = [];

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  vi.useRealTimers();
});

function setup(
  load: (signal: AbortSignal) => Promise<string>,
  nextDelay = () => null as number | null
) {
  vi.useFakeTimers();
  const states: TaskStatusPollState<string>[] = [];
  const stop = startTaskStatusPolling({
    load,
    nextDelay,
    onState: (state) => states.push(state),
  });
  stops.push(stop);
  return { states, stop, kinds: () => states.map((state) => state.kind) };
}

describe("task status polling", () => {
  test("only retries transient HTTP or network failures, with a finite budget", () => {
    for (const status of [400, 401, 403, 404]) {
      expect(taskStatusRetryDelayMs(status, 1)).toBeNull();
    }
    for (const status of [408, 429, 500, 503, undefined]) {
      expect(
        [1, 2, 3, 4].map((n) => taskStatusRetryDelayMs(status, n))
      ).toEqual([1000, 2000, 4000, null]);
    }
  });

  test("recovers from a 503 and stops after a terminal result", async () => {
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce(new TaskStatusHttpError(503))
      .mockResolvedValue("completed");
    const view = setup(load);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.kinds()).toEqual(["loading", "retrying"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.states.at(-1)).toEqual({ kind: "ready", value: "completed" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  test("authorization failure stops without retrying", async () => {
    const load = vi.fn(async () => {
      throw new TaskStatusHttpError(401);
    });
    const view = setup(load);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(view.kinds()).toEqual(["loading", "unavailable"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  test("network retries are bounded", async () => {
    const load = vi.fn(async () => {
      throw new Error("network");
    });
    const view = setup(load);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(view.kinds()).toEqual([
      "loading",
      "retrying",
      "retrying",
      "retrying",
      "unavailable",
    ]);
    expect(load).toHaveBeenCalledTimes(4);
  });

  test("a hung read times out, aborts and recovers", async () => {
    let signal: AbortSignal | undefined;
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockImplementationOnce((s) => {
        signal = s;
        return new Promise(() => undefined);
      })
      .mockResolvedValue("completed");
    const view = setup(load);
    await vi.advanceTimersByTimeAsync(TASK_STATUS_TIMEOUT_MS);
    expect(signal?.aborted).toBe(true);
    expect(view.states.at(-1)).toEqual({ kind: "retrying", delayMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.states.at(-1)).toEqual({ kind: "ready", value: "completed" });
  });

  test("unmount cancels the request and suppresses a late result", async () => {
    let signal: AbortSignal | undefined;
    let resolve!: (value: string) => void;
    const view = setup((s) => {
      signal = s;
      return new Promise((r) => {
        resolve = r;
      });
    });
    view.stop();
    expect(signal?.aborted).toBe(true);
    resolve("completed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(view.kinds()).toEqual(["loading"]);
  });

  test("a successful read resets the consecutive-failure budget", async () => {
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce(new TaskStatusHttpError(503))
      .mockRejectedValueOnce(new TaskStatusHttpError(503))
      .mockResolvedValueOnce("running")
      .mockRejectedValue(new TaskStatusHttpError(503));
    const view = setup(load, () => 4000);
    await vi.advanceTimersByTimeAsync(7000);
    expect(view.states.at(-1)).toEqual({ kind: "retrying", delayMs: 1000 });
  });
});
