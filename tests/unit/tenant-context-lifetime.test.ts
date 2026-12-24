import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  shared: { execute: vi.fn() },
}));
vi.mock("@/lib/db/pool-lifecycle", () => ({
  attachPostgresPool: () => ({}),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/date-params", () => ({ drizzleDateSafe: () => m.shared }));

import { db } from "@/lib/db/queries";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => vi.clearAllMocks());

describe("tenant context lifetime", () => {
  it("rejects a delayed query after its owner has ended, without using either closed or shared DB", async () => {
    const resume = deferred();
    const transaction = { execute: vi.fn() };
    let delayed!: Promise<unknown>;
    await runWithCommanderDb(transaction, async () => {
      delayed = (async () => {
        await resume.promise;
        return db.execute(sql`select 1`);
      })();
    });
    resume.resolve();
    await expect(delayed).rejects.toThrow("tenant_transaction_closed");
    expect(transaction.execute).not.toHaveBeenCalled();
    expect(m.shared.execute).not.toHaveBeenCalled();
  });

  it("retains caller-owned lifetime beyond the callback, then rejects inherited queries when COMMIT settles", async () => {
    const duringCommit = deferred();
    const afterCommit = deferred();
    const checked = deferred();
    const transaction = { execute: vi.fn().mockResolvedValue([1]) };
    const lifetime = { active: true };
    let delayed!: Promise<unknown>;
    await runWithCommanderDb(
      transaction,
      async () => {
        delayed = (async () => {
          await duringCommit.promise;
          expect(commanderActiveDb()).toBe(transaction);
          await db.execute(sql`select 1`);
          checked.resolve();
          await afterCommit.promise;
          return db.execute(sql`select 2`);
        })();
      },
      lifetime
    );
    duringCommit.resolve();
    await checked.promise;
    lifetime.active = false;
    afterCommit.resolve();
    await expect(delayed).rejects.toThrow("tenant_transaction_closed");
    expect(transaction.execute).toHaveBeenCalledOnce();
    expect(m.shared.execute).not.toHaveBeenCalled();
  });

  it("restores the caller's context after a nested scope, without changing unrelated work", async () => {
    const outer = { execute: vi.fn().mockResolvedValue(["outer"]) };
    const inner = { execute: vi.fn().mockResolvedValue(["inner"]) };
    await runWithCommanderDb(outer, async () => {
      await runWithCommanderDb(inner, async () => {
        expect(await db.execute(sql`select 1`)).toEqual(["inner"]);
      });
      expect(await db.execute(sql`select 2`)).toEqual(["outer"]);
    });
    expect(commanderActiveDb()).toBeNull();
    m.shared.execute.mockResolvedValue(["shared"]);
    expect(await db.execute(sql`select 3`)).toEqual(["shared"]);
  });
});
