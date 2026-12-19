import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const waitUntil = vi.fn();
vi.mock("@vercel/functions", () => ({
  waitUntil: (p: Promise<unknown>) => waitUntil(p),
}));

import { DeadlineExceeded, withDeadline } from "@/lib/async/deadline";
import { section } from "@/lib/dashboard/sections";
import {
  attachPostgresPool,
  holdUntilIdle,
  poolLifecycleOptions,
} from "@/lib/db/pool-lifecycle";

/**
 * /admin and /workspace/home went blank in production: a pooled postgres.js connection that survived
 * an instance freeze left queries waiting forever (Postgres showed them `active` in `ClientRead`).
 */

const never = () => new Promise<never>(() => undefined);

describe("pool lifecycle keeps the instance awake until idle connections close", () => {
  const saved = process.env.VERCEL;
  beforeEach(() => {
    waitUntil.mockClear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.VERCEL = saved;
  });

  it("registers one waitUntil that settles just after the idle timeout", async () => {
    process.env.VERCEL = "1";
    holdUntilIdle(5);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    let settled = false;
    (waitUntil.mock.calls[0][0] as Promise<void>).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(settled).toBe(true);
  });

  it("a new query extends the hold and releases the previous one", async () => {
    process.env.VERCEL = "1";
    holdUntilIdle(5);
    const first = waitUntil.mock.calls[0][0] as Promise<void>;
    let firstSettled = false;
    first.then(() => {
      firstSettled = true;
    });
    await vi.advanceTimersByTimeAsync(3000);
    holdUntilIdle(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(firstSettled).toBe(true);
    expect(waitUntil).toHaveBeenCalledTimes(2);
  });

  it("does nothing outside Vercel", () => {
    delete process.env.VERCEL;
    holdUntilIdle(5);
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("wraps the entry points drizzle uses and keeps their results", async () => {
    process.env.VERCEL = "1";
    const raw = {
      unsafe: vi.fn((q: string) => `ran ${q}`),
      begin: vi.fn(async () => "committed"),
      options: { parsers: {}, serializers: {} },
    };
    const client = attachPostgresPool(() => raw) as typeof raw;
    expect(client.unsafe("update t set x = 1" as never)).toBe(
      "ran update t set x = 1"
    );
    await expect(client.begin()).resolves.toBe("committed");
    expect(waitUntil).toHaveBeenCalledTimes(2);
  });

  it("idle connections are short-lived and never reused for long", () => {
    expect(poolLifecycleOptions()).toEqual({
      idle_timeout: 5,
      max_lifetime: 60,
    });
  });
});

describe("a stuck read cannot blank a page", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a dashboard card that never settles renders as unavailable after its limit", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const result = section(never, "wallet", 8000);
    await vi.advanceTimersByTimeAsync(8000);
    await expect(result).resolves.toEqual({ ok: false });
    expect(errors).toHaveBeenCalledWith(
      "dashboard section unavailable",
      "wallet",
      expect.stringMatching(/timed out/)
    );
    errors.mockRestore();
  });

  it("a healthy card still returns its data", async () => {
    await expect(section(async () => 42, "plan")).resolves.toEqual({
      ok: true,
      data: 42,
    });
  });

  it("the admin gate rejects with a named deadline instead of waiting forever", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const gate = withDeadline(never(), 10_000, "admin.page.context");
    const assertion = expect(gate).rejects.toBeInstanceOf(DeadlineExceeded);
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    errors.mockRestore();
  });
});
