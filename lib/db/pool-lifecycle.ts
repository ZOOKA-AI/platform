import { waitUntil } from "@vercel/functions";

/**
 * Keeps a Vercel function awake until its postgres.js pools have closed their idle connections.
 *
 * Why: on Fluid compute an instance is frozen between requests. A pooled connection that is idle (or
 * mid-write) when the instance freezes can be dead when it thaws, and postgres.js reuses it anyway.
 * The next query is written into a dead socket: Postgres shows the session `active` in `ClientRead`
 * (waiting for the rest of the message), the app's promise never settles, and every later query
 * queued on that connection hangs with it. In production this blanked /admin and /workspace/home
 * until the 300-second function timeout. The repeated `TimeoutNegativeWarning` is the same freeze
 * seen from the other side: timers scheduled before the freeze are already overdue when it thaws.
 *
 * `attachDatabasePool` from @vercel/functions does exactly this for pg, mysql and mongodb pools, but
 * not for postgres.js, which has no pool events. `attachPostgresPool` wraps the two entry points
 * drizzle uses (`unsafe` and `begin`) so every query calls `holdUntilIdle`, and the instance stays up
 * until `idle_timeout` has closed the connections: nothing stale survives a freeze.
 *
 * Not the `debug` option: with a debug function set, postgres.js makes query text and parameters
 * enumerable on errors, so any logged error would print parameter values.
 */

/** Seconds an idle pooled connection lives. Short, because the instance is held awake meanwhile. */
export const POOL_IDLE_TIMEOUT_SECONDS = 5;

let timer: ReturnType<typeof setTimeout> | null = null;
let release: (() => void) | null = null;

export function holdUntilIdle(
  idleSeconds: number = POOL_IDLE_TIMEOUT_SECONDS
): void {
  if (!process.env.VERCEL) {
    return;
  }
  if (timer) {
    clearTimeout(timer);
    release?.();
  }
  const settled = new Promise<void>((resolve) => {
    release = resolve;
  });
  // A little longer than the idle timeout, so postgres.js has closed the sockets first.
  timer = setTimeout(
    () => {
      timer = null;
      release?.();
    },
    idleSeconds * 1000 + 500
  );
  try {
    waitUntil(settled);
  } catch {
    // Outside a request (build, scripts) there is nothing to keep alive.
  }
}

/** Connection options every module-level postgres.js pool in the app should share. */
export function poolLifecycleOptions(
  idleSeconds: number = POOL_IDLE_TIMEOUT_SECONDS
) {
  return {
    idle_timeout: idleSeconds,
    // Never reuse a connection for long: a stale one is replaced instead of trusted.
    max_lifetime: 60,
  };
}

/**
 * A read that has not answered after this long is treated as stuck, not slow. In production the
 * stuck ones sit in Postgres as `active` / `ClientRead` on a parameterized statement: postgres.js
 * with prepare:false sends Parse+Describe+Flush and waits for the parameter description before
 * Bind/Execute, and through the pooler that answer sometimes never arrives (porsager/postgres#970).
 * Nothing has executed at that point, so a read is safe to run again.
 */
export const QUERY_STUCK_AFTER_MS = 6000;

/** The pieces of a postgres.js client this module touches. */
interface PoolLike {
  (...args: never[]): unknown;
  unsafe: (...args: never[]) => unknown;
  begin: (...args: never[]) => unknown;
  end: (options?: { timeout?: number }) => Promise<void>;
  options: {
    parsers: Record<string, unknown>;
    serializers: Record<string, unknown>;
  };
}

type QueryLike = PromiseLike<unknown> & {
  isRaw?: boolean | "values";
  values?: () => unknown;
  raw?: () => unknown;
};

const READ = /^\s*\(?\s*select\b/i;

export interface PoolEvents {
  onStuck?: (info: {
    label: string;
    retried: boolean;
    decision: StuckDecision;
  }) => void;
}

/**
 * Pools are not swapped more often than this. A read stuck on a pool younger than this points at a
 * slow database rather than a dead connection: retrying would only double the load (a retry storm),
 * so that read fails instead.
 */
export const MIN_SWAP_INTERVAL_MS = 15_000;
/** Most retries one pool handle runs at the same time; beyond this a stuck read fails. */
export const MAX_CONCURRENT_RETRIES = 10;
/** How long a replaced pool may finish its own work before its sockets are destroyed. */
const OLD_POOL_GRACE_SECONDS = 5;

export type StuckDecision =
  | "swap_and_retry"
  | "retry_on_fresh_pool"
  | "fail_database_slow"
  | "fail_retry_budget"
  | "fail_after_retry";

export interface PoolStats {
  label: string;
  generation: number;
  swaps: number;
  retries: number;
  retriesInFlight: number;
  failedStuck: number;
  poolsClosing: number;
}

const registry = new Map<string, () => PoolStats>();

/** Watchdog counters for every pool in this instance (for logs, health checks and tests). */
export function poolStats(): PoolStats[] {
  return [...registry.values()].map((read) => read());
}

type LogLevel = "info" | "warn" | "error";

/**
 * Level per event. Only a stuck query is an error; pool.first_query is a timing record and was
 * filling the production error view (100 "errors" in 2h, none of them failures), hiding real ones.
 */
export const DB_LOG_LEVELS: Record<string, LogLevel> = {
  "pool.first_query": "info",
  "watchdog.retry_ok": "warn",
  watchdog: "error",
};

const log = (event: string, fields: Record<string, unknown>) => {
  // One JSON line per event: searchable in runtime logs, never carries SQL text or values.
  const line = JSON.stringify({ msg: `db.${event}`, ...fields });
  const level = DB_LOG_LEVELS[event] ?? "error";
  if (level === "info") {
    console.info(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.error(line);
  }
};

/**
 * A postgres.js pool that replaces itself when a query gets stuck.
 *
 * - Every query keeps the instance awake until idle connections close (holdUntilIdle).
 * - A SELECT that does not settle within `stuckAfterMs` is abandoned. If the pool it ran on is
 *   older than MIN_SWAP_INTERVAL_MS it is swapped for a fresh one (the old one gets 5s to finish
 *   other work, then its sockets are destroyed, which also frees the stuck backend) and the read
 *   runs once more on the fresh pool. At most one swap per interval, at most
 *   MAX_CONCURRENT_RETRIES retries in flight, and never a second retry.
 * - Writes and transactions are not timed: re-running them is not safe in general.
 *
 * Callers keep one object for the life of the process: drizzle holds it, so the swap is invisible
 * to them. Type parsers and serializers set on the first pool (by drizzle and drizzleDateSafe) are
 * carried over to each replacement.
 */
export function attachPostgresPool<T>(
  create: () => T,
  label = "db",
  stuckAfterMs: number = QUERY_STUCK_AFTER_MS,
  events: PoolEvents = {},
  clock: () => number = () => Date.now()
): T {
  let generation = 0;
  let current = create() as unknown as PoolLike;
  let createdAt = clock();
  /** When the last swap happened; the first pool was not created by one. */
  let lastSwapAt: number | null = null;
  let firstQueryLogged = false;
  const stats = {
    swaps: 0,
    retries: 0,
    retriesInFlight: 0,
    failedStuck: 0,
    poolsClosing: 0,
  };
  registry.set(label, () => ({ label, generation, ...stats }));

  const swap = () => {
    generation++;
    stats.swaps++;
    const old = current;
    const fresh = create() as unknown as PoolLike;
    Object.assign(fresh.options.parsers, old.options.parsers);
    Object.assign(fresh.options.serializers, old.options.serializers);
    current = fresh;
    createdAt = clock();
    lastSwapAt = createdAt;
    firstQueryLogged = false;
    stats.poolsClosing++;
    old
      .end({ timeout: OLD_POOL_GRACE_SECONDS })
      .catch(() => undefined)
      .finally(() => {
        stats.poolsClosing--;
      });
  };

  /** What to do with a read that did not answer in time. Pure apart from the swap it may cause. */
  const swappedRecently = () =>
    lastSwapAt !== null && clock() - lastSwapAt < MIN_SWAP_INTERVAL_MS;

  const decide = (issuedOn: number, retried: boolean): StuckDecision => {
    if (retried) {
      if (issuedOn === generation && !swappedRecently()) {
        swap();
      }
      return "fail_after_retry";
    }
    if (stats.retriesInFlight >= MAX_CONCURRENT_RETRIES) {
      return "fail_retry_budget";
    }
    if (issuedOn !== generation) {
      return "retry_on_fresh_pool";
    }
    // Stuck on a pool that a swap made moments ago: the database is slow, not the connection dead.
    if (swappedRecently()) {
      return "fail_database_slow";
    }
    swap();
    return "swap_and_retry";
  };

  const replay = (args: unknown[], mode: QueryLike["isRaw"]) => {
    const again = (current.unsafe as (...a: unknown[]) => QueryLike)(...args);
    if (mode === "values") {
      again.values?.();
    } else if (mode === true) {
      again.raw?.();
    }
    return again;
  };

  const noteFirstQuery = (issuedOn: number, startedAt: number) => {
    if (firstQueryLogged || issuedOn !== generation) {
      return;
    }
    firstQueryLogged = true;
    // Connect + first round trip on a new pool: the cost a cold instance or a swap adds.
    log("pool.first_query", {
      label,
      generation,
      ms: clock() - startedAt,
      poolAgeMs: clock() - createdAt,
      instanceUptimeS: Math.round(process.uptime()),
    });
  };

  /** Settles like `query`, or retries once on a fresh pool when it is stuck. */
  const watch = (
    query: QueryLike,
    args: unknown[],
    originalThen: QueryLike["then"],
    retried: boolean,
    issuedOn: number,
    startedAt: number
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) {
          return;
        }
        done = true;
        const decision = decide(issuedOn, retried);
        events.onStuck?.({ label, retried, decision });
        log("watchdog", {
          label,
          decision,
          waitedMs: clock() - startedAt,
          generation,
          ...stats,
        });
        if (
          decision === "swap_and_retry" ||
          decision === "retry_on_fresh_pool"
        ) {
          stats.retries++;
          stats.retriesInFlight++;
          const retryStartedAt = clock();
          const again = replay(args, query.isRaw);
          watch(again, args, again.then, true, generation, retryStartedAt)
            .then((value) => {
              log("watchdog.retry_ok", {
                label,
                retryMs: clock() - retryStartedAt,
                totalMs: clock() - startedAt,
              });
              resolve(value);
            }, reject)
            .finally(() => {
              stats.retriesInFlight--;
            });
          return;
        }
        stats.failedStuck++;
        reject(
          new Error(
            decision === "fail_after_retry"
              ? `${label}: query did not answer within ${stuckAfterMs}ms (after a retry)`
              : decision === "fail_retry_budget"
                ? `${label}: query did not answer within ${stuckAfterMs}ms (retry budget exhausted)`
                : `${label}: query did not answer within ${stuckAfterMs}ms (database slow, not retried)`
          )
        );
      }, stuckAfterMs);
      originalThen.call(
        query,
        (value: unknown) => {
          if (done) {
            return;
          }
          done = true;
          clearTimeout(timer);
          noteFirstQuery(issuedOn, startedAt);
          resolve(value);
        },
        (error: unknown) => {
          if (done) {
            return;
          }
          done = true;
          clearTimeout(timer);
          reject(error);
        }
      );
    });

  const unsafe = (...args: unknown[]) => {
    holdUntilIdle();
    const issuedOn = generation;
    const query = (current.unsafe as (...a: unknown[]) => QueryLike)(...args);
    if (typeof args[0] !== "string" || !READ.test(args[0])) {
      return query;
    }
    const originalThen = query.then;
    let settled: Promise<unknown> | null = null;
    // postgres.js queries run when first awaited; .values()/.raw() are set before that, so the
    // replay can repeat them. catch/finally go through then.
    function subscribe(
      onFulfilled?: (v: unknown) => unknown,
      onRejected?: (e: unknown) => unknown
    ) {
      settled ??= watch(query, args, originalThen, false, issuedOn, clock());
      return settled.then(onFulfilled, onRejected);
    }
    // Intercept the existing Promise continuation without mutating the driver's
    // Query. Chained row selectors return their receiver and stay monitored.
    return new Proxy(query, {
      get(target, property, receiver) {
        return property === "then"
          ? subscribe
          : Reflect.get(target, property, receiver);
      },
    });
  };

  const begin = (...args: unknown[]) => {
    holdUntilIdle();
    return (current.begin as (...a: unknown[]) => unknown)(...args);
  };

  const handle = new Proxy(
    function pool() {
      return undefined;
    } as unknown as PoolLike,
    {
      apply(_target, _this, args: unknown[]) {
        holdUntilIdle();
        return (current as unknown as (...a: unknown[]) => unknown)(...args);
      },
      get(_target, prop) {
        if (prop === "unsafe") {
          return unsafe;
        }
        if (prop === "begin") {
          return begin;
        }
        const value = Reflect.get(current as object, prop);
        return typeof value === "function" ? value.bind(current) : value;
      },
      set(_target, prop, value) {
        return Reflect.set(current as object, prop, value);
      },
      has(_target, prop) {
        return Reflect.has(current as object, prop);
      },
    }
  );
  return handle as unknown as T;
}
