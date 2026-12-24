import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Carries the tenant transaction to the code that runs inside it.
 *
 * The Commander functions take no database argument: they use a shared handle.
 * Threading a transaction through every signature would touch twenty call sites
 * and would be forgotten by the twenty-first. Instead the request publishes its
 * transaction here, and the shared handle resolves to it for the duration of that
 * request only. If nothing is published, the handle falls back to the shared
 * connection, which is the unchanged behaviour when the flag is off.
 *
 * Deliberately typed as unknown: this module must not depend on the query
 * builder, so tests can publish any handle that behaves like one.
 */
export type CommanderDb = unknown;

/** A transaction owner closes this only after COMMIT or ROLLBACK settles. */
export interface CommanderDbLifetime {
  active: boolean;
}

interface CommanderDbContext {
  db: CommanderDb;
  lifetime: CommanderDbLifetime;
}

const storage = new AsyncLocalStorage<CommanderDbContext>();

/** The transaction published for the current request, or null. */
export function commanderActiveDb(): CommanderDb {
  const context = storage.getStore();
  return context?.lifetime.active ? context.db : null;
}

/** An inherited async context must never reuse a completed transaction. */
export function commanderContextEnded(): boolean {
  const context = storage.getStore();
  return Boolean(context && !context.lifetime.active);
}

/**
 * Publishes the handle for this async context. Transaction owners pass their own
 * lifetime because resolving the callback precedes the driver's actual COMMIT.
 * Standalone callers close the context when their work has finished.
 */
export async function runWithCommanderDb<T>(
  db: CommanderDb,
  work: () => Promise<T>,
  lifetime?: CommanderDbLifetime
): Promise<T> {
  const ownedLifetime = lifetime ?? { active: true };
  try {
    return await storage.run({ db, lifetime: ownedLifetime }, work);
  } finally {
    if (!lifetime) {
      ownedLifetime.active = false;
    }
  }
}
