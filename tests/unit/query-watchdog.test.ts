import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));

import {
  attachPostgresPool,
  DB_LOG_LEVELS,
  MAX_CONCURRENT_RETRIES,
  MIN_SWAP_INTERVAL_MS,
  poolStats,
} from "@/lib/db/pool-lifecycle";

/**
 * Production: random parameterized reads sat in Postgres as `active`/`ClientRead` forever (the
 * pooler never delivered the Describe answer), holding their request until the 300s limit.
 */

// A distinct Promise subclass keeps Promise.resolve(query) on the same
// thenable assimilation path that postgres.js uses. Capture the selected
// row mode after the caller has had a chance to chain .values() or .raw().
class FakeQuery extends Promise<unknown> {
  isRaw: boolean | "values" = false;
  static override get [Symbol.species]() {
    return Promise;
  }
  constructor(result: unknown, stuck: boolean) {
    super((resolve) => {
      if (!stuck) {
        queueMicrotask(() =>
          resolve(this.isRaw === "values" ? [[result]] : [{ v: result }])
        );
      }
    });
  }
  values() {
    this.isRaw = "values";
    return this;
  }
  raw() {
    this.isRaw = true;
    return this;
  }
}

function fakePool(name: string, stuckReads: boolean) {
  const pool = Object.assign(() => `${name} tagged`, {
    tag: name,
    unsafe: vi.fn(
      (sql: string, _params?: unknown) =>
        new FakeQuery(name, stuckReads && /select/i.test(sql))
    ),
    begin: vi.fn(async () => `${name} tx`),
    end: vi.fn(async () => undefined),
    options: {
      parsers: {} as Record<string, unknown>,
      serializers: {} as Record<string, unknown>,
    },
  });
  return pool;
}

afterEach(() => vi.useRealTimers());

describe("a stuck read is retried on a fresh pool", () => {
  it("abandons the stuck read, swaps the pool, and answers from the fresh one", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pools = [fakePool("first", true), fakePool("second", false)];
    let n = 0;
    const handle = attachPostgresPool(
      () => pools[n++],
      "main",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    pools[0].options.parsers["1184"] = "drizzle-parser";
    pools[0].options.serializers["1114"] = "date-safe-serializer";

    const result = Promise.resolve(
      handle.unsafe("select v from t where id = $1", [1] as never).values()
    );
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toEqual([["second"]]);
    expect(pools[0].end).toHaveBeenCalledWith({ timeout: 5 });
    expect(pools[1].options.parsers["1184"]).toBe("drizzle-parser");
    expect(pools[1].options.serializers["1114"]).toBe("date-safe-serializer");
    // Later work goes to the fresh pool, through the same handle.
    await expect(handle.begin()).resolves.toBe("second tx");
    expect(handle()).toBe("second tagged");
  });

  it("many reads stuck on the same pool cause one swap, all answered by the fresh pool", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pools = [
      fakePool("first", true),
      fakePool("second", false),
      fakePool("third", false),
    ];
    let n = 0;
    const handle = attachPostgresPool(
      () => pools[n++],
      "main",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    const reads = Array.from({ length: 10 }, () =>
      Promise.resolve(handle.unsafe("select v from t"))
    );
    await vi.advanceTimersByTimeAsync(100);
    await expect(Promise.all(reads)).resolves.toEqual(
      Array.from({ length: 10 }, () => [{ v: "second" }])
    );
    expect(n).toBe(2);
    expect(pools[0].end).toHaveBeenCalledTimes(1);
  });

  it("gives up with an error when the retry is stuck too", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let n = 0;
    const handle = attachPostgresPool(
      () => fakePool(`p${n++}`, true),
      "main",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    const result = Promise.resolve(handle.unsafe("select 1"));
    const assertion = expect(result).rejects.toThrow(
      /did not answer within 100ms \(after a retry\)/
    );
    await vi.advanceTimersByTimeAsync(200);
    await assertion;
  });

  it("never times or re-runs a write", async () => {
    vi.useFakeTimers();
    const pool = fakePool("only", true);
    const handle = attachPostgresPool(
      () => pool,
      "main",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    const q = handle.unsafe("insert into t values ($1)", [1] as never);
    // A write keeps the original inherited Promise method. The watchdog would
    // install its own then and replace that exact reference.
    expect(Object.hasOwn(q, "then")).toBe(false);
    expect(q.then).toBe(FakeQuery.prototype.then);
    expect((q as FakeQuery).then.toString()).not.toMatch(/settled/);
    await vi.advanceTimersByTimeAsync(500);
    expect(pool.unsafe).toHaveBeenCalledTimes(1);
    expect(pool.end).not.toHaveBeenCalled();
  });

  it("a healthy read answers normally with no swap", async () => {
    const pool = fakePool("only", false);
    const handle = attachPostgresPool(
      () => pool,
      "main",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    await expect(
      Promise.resolve(handle.unsafe("select v from t"))
    ).resolves.toEqual([{ v: "only" }]);
    expect(pool.end).not.toHaveBeenCalled();
  });
});

const admin = process.env.ZOOKA_TEST_PG_ADMIN;
describe.skipIf(!admin)(
  "drizzle on the watched pool, against real Postgres",
  () => {
    it("keeps working, with its date handling, across a pool swap", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const postgres = (await import("postgres")).default;
      const { drizzleDateSafe } = await import("@/lib/db/date-params");
      const { sql } = await import("drizzle-orm");
      const created: Array<{
        end: (o?: { timeout?: number }) => Promise<void>;
      }> = [];
      const client = attachPostgresPool(
        () => {
          const c = postgres(admin as string, { prepare: false, max: 2 });
          created.push(c);
          return c;
        },
        "test",
        300
      );
      const db = drizzleDateSafe(client);
      try {
        const at = new Date("2026-01-02T03:04:05.000Z");
        const before = (await db.execute(
          sql`select ${at}::timestamptz as at, ${7}::int as n`
        )) as unknown as { at: unknown; n: number }[];
        expect(before[0].n).toBe(7);

        // A read slower than the stuck limit: swapped and retried, then reported.
        const slow = await db
          .execute(sql`select pg_sleep(${1}) as s`)
          .catch((e: Error & { cause?: Error }) => e);
        expect(
          String((slow as Error & { cause?: Error }).cause?.message ?? slow)
        ).toMatch(/did not answer within 300ms \(after a retry\)/);
        expect(created.length).toBeGreaterThanOrEqual(2);

        const after = (await db.execute(
          sql`select ${at}::timestamptz as at, ${8}::int as n`
        )) as unknown as { at: unknown; n: number }[];
        expect(after[0].n).toBe(8);
        expect(String(after[0].at)).toBe(String(before[0].at));
        const tx = await db.transaction(
          async (t) =>
            (await t.execute(sql`select ${9}::int as n`)) as unknown as {
              n: number;
            }[]
        );
        expect(tx[0].n).toBe(9);
      } finally {
        await Promise.all(
          created.map((c) => c.end({ timeout: 1 }).catch(() => undefined))
        );
      }
    });
  }
);

describe("no retry storm, no pile of pools", () => {
  it("a read stuck right after a swap fails instead of swapping and retrying again", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let n = 0;
    const created: ReturnType<typeof fakePool>[] = [];
    const handle = attachPostgresPool(
      () => {
        const p = fakePool(`p${n++}`, true);
        created.push(p);
        return p;
      },
      "main",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    const first = Promise.resolve(handle.unsafe("select 1"));
    const firstDone = expect(first).rejects.toThrow(/after a retry/);
    await vi.advanceTimersByTimeAsync(200);
    await firstDone;
    // A new read on the pool the swap just made: slow database, so no further swap or retry.
    const second = Promise.resolve(handle.unsafe("select 2"));
    const secondDone = expect(second).rejects.toThrow(
      /database slow, not retried/
    );
    await vi.advanceTimersByTimeAsync(100);
    await secondDone;
    expect(created).toHaveLength(2);
  });

  it("allows another swap once the interval has passed", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let n = 0;
    const pools = [
      fakePool("a", true),
      fakePool("b", false),
      fakePool("c", false),
    ];
    const handle = attachPostgresPool(
      () => pools[n++],
      "interval",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    const r1 = Promise.resolve(handle.unsafe("select 1"));
    await vi.advanceTimersByTimeAsync(100);
    await expect(r1).resolves.toEqual([{ v: "b" }]);
    expect(n).toBe(2);
    await vi.advanceTimersByTimeAsync(MIN_SWAP_INTERVAL_MS);
    pools[1].unsafe.mockImplementation(() => new FakeQuery("b", true)); // pool b goes bad later
    const r2 = Promise.resolve(handle.unsafe("select 2"));
    await vi.advanceTimersByTimeAsync(100);
    await expect(r2).resolves.toEqual([{ v: "c" }]);
    expect(n).toBe(3);
    const s = poolStats().find((x) => x.label === "interval");
    expect(s?.swaps).toBe(2);
  });

  it("caps retries in flight", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let n = 0;
    const handle = attachPostgresPool(
      () => fakePool(`q${n++}`, true),
      "budget",
      100
    ) as unknown as ReturnType<typeof fakePool>;
    const reads = Array.from({ length: MAX_CONCURRENT_RETRIES + 5 }, (_, i) =>
      Promise.resolve(handle.unsafe(`select ${i}`)).then(
        () => "ok",
        (e: Error) => e.message
      )
    );
    await vi.advanceTimersByTimeAsync(250); // first wait + the retries' own wait
    const results = await Promise.all(reads);
    expect(results.filter((m) => /after a retry/.test(m))).toHaveLength(
      MAX_CONCURRENT_RETRIES
    );
    expect(
      results.filter((m) => /retry budget exhausted/.test(m))
    ).toHaveLength(5);
    expect(n).toBe(2); // one swap for all of them
  });
});

describe("db log levels", () => {
  it("only a stuck query is an error; the first-query timing record is info", () => {
    expect(DB_LOG_LEVELS["pool.first_query"]).toBe("info");
    expect(DB_LOG_LEVELS["watchdog.retry_ok"]).toBe("warn");
    expect(DB_LOG_LEVELS.watchdog).toBe("error");
  });
});
