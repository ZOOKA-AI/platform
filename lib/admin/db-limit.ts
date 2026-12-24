import "server-only";

/**
 * A ceiling on how many admin reads may be in flight at once.
 *
 * The watchdog logs the real problem: on a cold `/admin` the page fires every section's reads at the
 * same time, the pooler answers some of them slowly, and the reads that pass six seconds are treated
 * as stuck (`fail_database_slow` / `fail_retry_budget`). A stuck read is not a wrong answer, it is a
 * wasted connection, and the sections behind it show "unavailable".
 *
 * The batching in command-center and overview removes most of the round trips; this keeps whatever
 * is left from arriving all at once. Four is the width that keeps a warm page inside its budget
 * while leaving room for the workspace section, which renders in its own Suspense boundary.
 */
export const MAX_CONCURRENT_ADMIN_READS = 4;

let active = 0;
const waiting: (() => void)[] = [];

/** For tests and the health view: how many admin reads are running right now. */
export function adminReadsInFlight(): number {
  return active;
}

export async function limited<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT_ADMIN_READS) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active += 1;
  try {
    return await run();
  } finally {
    active -= 1;
    const next = waiting.shift();
    if (next) {
      next();
    }
  }
}
