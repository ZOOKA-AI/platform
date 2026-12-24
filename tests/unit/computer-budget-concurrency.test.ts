// The owner's Computer test budget must hold under concurrent runs (atomic reservation).
// Runs only against a real PostgreSQL server (QUOTA_PG_URL), like usage-reservation-concurrency.
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const URL_ = process.env.QUOTA_PG_URL;

describe.skipIf(!URL_)("Computer test budget under concurrency", () => {
  let admin: postgres.Sql;
  let root: postgres.Sql;
  const dbName = `computer_budget_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let store: typeof import("@/lib/computer/metering-store");
  let q: typeof import("@/lib/db/queries");
  const org = randomUUID();
  const other = randomUUID();
  const user = randomUUID();

  beforeAll(async () => {
    root = postgres(URL_ as string, { max: 1, onnotice: () => undefined });
    await root.unsafe(`CREATE DATABASE ${dbName}`);
    const url = new URL(URL_ as string);
    url.pathname = `/${dbName}`;
    admin = postgres(url.toString(), { max: 1, onnotice: () => undefined });
    await admin.unsafe(`
      CREATE TABLE "Organization" (id uuid PRIMARY KEY, name text NOT NULL DEFAULT 'x', "createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "User" (id uuid PRIMARY KEY, email varchar(64) NOT NULL, password varchar(64));
      CREATE TABLE "UsageEvent" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organizationId" uuid NOT NULL REFERENCES "Organization"(id) ON DELETE CASCADE,
        "userId" uuid NOT NULL REFERENCES "User"(id),
        event varchar(64) NOT NULL,
        quantity integer NOT NULL DEFAULT 1,
        "createdAt" timestamp NOT NULL DEFAULT now()
      );`);
    await admin`INSERT INTO "Organization" (id) VALUES (${org}), (${other})`;
    await admin`INSERT INTO "User" (id, email) VALUES (${user}, 'qa@example.test')`;
    process.env.DATABASE_URL = url.toString();
    q = await import("@/lib/db/queries");
    store = await import("@/lib/computer/metering-store");
  });

  afterAll(async () => {
    await admin?.end();
    const queries = q as unknown as {
      db?: { $client?: { end?: () => Promise<void> } };
    };
    await queries?.db?.$client?.end?.().catch(() => undefined);
    await root
      ?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
      .catch(() => undefined);
    await root?.end();
  });

  const total = async (o: string) =>
    Number(
      (
        await admin`SELECT coalesce(sum(quantity),0)::bigint AS s FROM "UsageEvent" WHERE "organizationId" = ${o} AND event = 'computer_budget_microusd'`
      )[0].s
    );

  it("12 simultaneous runs against a budget that covers 3 worst cases: exactly 3 reserve, the cap holds", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        store.reserveComputerBudget({
          organizationId: org,
          userId: user,
          microUsd: 10_000,
          budgetMicroUsd: 30_000,
        })
      )
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(await total(org)).toBe(30_000);
  });

  it("an unsettled reservation counts; settling frees the unused part and never grows it", async () => {
    const first = await store.reserveComputerBudget({
      organizationId: other,
      userId: user,
      microUsd: 20_000,
      budgetMicroUsd: 30_000,
    });
    expect(first.ok).toBe(true);
    const blocked = await store.reserveComputerBudget({
      organizationId: other,
      userId: user,
      microUsd: 20_000,
      budgetMicroUsd: 30_000,
    });
    expect(blocked.ok).toBe(false);
    if (!first.ok) {
      throw new Error("unreachable");
    }
    await store.closeComputerBudget({
      organizationId: other,
      reservationId: first.reservationId,
      microUsd: 4000,
    });
    expect(await total(other)).toBe(4000);
    await store.closeComputerBudget({
      organizationId: other,
      reservationId: first.reservationId,
      microUsd: 99_000,
    });
    expect(await total(other)).toBe(4000);
    const after = await store.reserveComputerBudget({
      organizationId: other,
      userId: user,
      microUsd: 20_000,
      budgetMicroUsd: 30_000,
    });
    expect(after.ok).toBe(true);
  });
});
