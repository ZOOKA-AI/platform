// #331: concurrent requests must not exceed a monthly limit.
//
// Runs only against a real PostgreSQL server (QUOTA_PG_URL), because the point
// is genuine concurrency across pooled connections; PGlite serialises on one
// connection and would prove nothing. Locally:
//   QUOTA_PG_URL=postgresql://postgres@127.0.0.1:55433/postgres pnpm vitest run tests/unit/usage-reservation-concurrency.test.ts
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taskUsageFixtureSql } from "../helpers/task-usage-schema";

const URL_ = process.env.QUOTA_PG_URL;

describe.skipIf(!URL_)("atomic usage reservation under concurrency", () => {
  let admin: postgres.Sql;
  let root: postgres.Sql;
  const dbName = `quota_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let q: typeof import("@/lib/db/queries");
  const orgA = randomUUID();
  const orgB = randomUUID();
  const user = randomUUID();

  beforeAll(async () => {
    // A throwaway database of its own, so the shared CI database is never touched.
    root = postgres(URL_ as string, { max: 1, onnotice: () => undefined });
    await root.unsafe(`CREATE DATABASE ${dbName}`);
    const url = new URL(URL_ as string);
    url.pathname = `/${dbName}`;
    const testUrl = url.toString();
    admin = postgres(testUrl, { max: 1, onnotice: () => undefined });
    await admin.unsafe(`
      ${taskUsageFixtureSql}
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
    await admin`INSERT INTO "Organization" (id) VALUES (${orgA}), (${orgB})`;
    await admin`INSERT INTO "User" (id, email) VALUES (${user}, 'qa@example.test')`;
    process.env.DATABASE_URL = testUrl;
    q = await import("@/lib/db/queries");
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

  const count = async (org: string, event: string) =>
    Number(
      (
        await admin`SELECT count(*)::int AS n FROM "UsageEvent" WHERE "organizationId" = ${org} AND event = ${event}`
      )[0].n
    );

  const burst = (
    org: string,
    event: "chat_message" | "agent_run",
    limit: number,
    n: number
  ) =>
    Promise.all(
      Array.from({ length: n }, () =>
        q.reserveWorkspaceUsage({
          organizationId: org,
          userId: user,
          event,
          limit,
        })
      )
    );

  it("12 simultaneous requests against a limit of 3 get exactly 3 units", async () => {
    const results = await burst(orgA, "agent_run", 3, 12);
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
    expect(await count(orgA, "agent_run")).toBe(3);
  });

  it("with one unit left, exactly one of 10 simultaneous requests wins", async () => {
    await admin`INSERT INTO "UsageEvent" ("organizationId", "userId", event) VALUES (${orgB}, ${user}, 'chat_message'), (${orgB}, ${user}, 'chat_message')`;
    const results = await burst(orgB, "chat_message", 3, 10);
    expect(results.filter((r) => r.allowed)).toHaveLength(1);
    expect(await count(orgB, "chat_message")).toBe(3);
  });

  it("5 simultaneous agent runs with exactly one unit left: one accepted (owner requirement)", async () => {
    const org = randomUUID();
    await admin`INSERT INTO "Organization" (id) VALUES (${org})`;
    for (let i = 0; i < 4; i++) {
      await admin`INSERT INTO "UsageEvent" ("organizationId", "userId", event) VALUES (${org}, ${user}, 'agent_run')`;
    }
    const results = await burst(org, "agent_run", 5, 5);
    expect(results.filter((r) => r.allowed)).toHaveLength(1);
    expect(await count(org, "agent_run")).toBe(5);
  });

  it("a voided reservation frees its unit; a failed turn is relabelled and not counted", async () => {
    const [denied] = await burst(orgA, "agent_run", 3, 1);
    expect(denied.allowed).toBe(false);
    const [kept] =
      await admin`SELECT id FROM "UsageEvent" WHERE "organizationId" = ${orgA} AND event = 'agent_run' LIMIT 1`;
    await q.settleWorkspaceUsageReservation({
      reservationId: kept.id,
      organizationId: orgA,
      outcome: "void",
    });
    expect(await count(orgA, "agent_run")).toBe(2);
    const again = await burst(orgA, "agent_run", 3, 4);
    expect(again.filter((r) => r.allowed)).toHaveLength(1);

    const [chat] = await burst(orgA, "chat_message", 5, 1);
    expect(chat.allowed).toBe(true);
    if (!chat.allowed) {
      return;
    }
    await q.settleWorkspaceUsageReservation({
      reservationId: chat.reservationId,
      organizationId: orgA,
      outcome: "failed",
    });
    expect(await count(orgA, "chat_message")).toBe(0);
    expect(await count(orgA, "chat_failed")).toBe(1);
  });

  it("settling is scoped to the workspace: another workspace's id is untouched", async () => {
    const [row] =
      await admin`SELECT id FROM "UsageEvent" WHERE "organizationId" = ${orgB} AND event = 'chat_message' LIMIT 1`;
    await q.settleWorkspaceUsageReservation({
      reservationId: row.id,
      organizationId: orgA,
      outcome: "void",
    });
    expect(await count(orgB, "chat_message")).toBe(3);
  });

  it("a costlier model reserves all its units at once, and never overdraws the quota", async () => {
    const org = randomUUID();
    await admin`INSERT INTO "Organization" (id) VALUES (${org})`;
    const units = async () =>
      Number(
        (
          await admin`SELECT coalesce(sum(quantity), 0)::int AS n FROM "UsageEvent" WHERE "organizationId" = ${org} AND event = 'chat_message'`
        )[0].n
      );
    // 10 units: an 8-unit message fits, then a second 8-unit one must not (8 + 8 > 10).
    const first = await q.reserveWorkspaceUsage({
      organizationId: org,
      userId: user,
      event: "chat_message",
      limit: 10,
      quantity: 8,
    });
    expect(first.allowed).toBe(true);
    expect(await units()).toBe(8);
    const second = await q.reserveWorkspaceUsage({
      organizationId: org,
      userId: user,
      event: "chat_message",
      limit: 10,
      quantity: 8,
    });
    expect(second).toMatchObject({ allowed: false, used: 8 });
    // Six simultaneous 1-unit messages against the 2 units left: exactly two win.
    const burstOne = await Promise.all(
      Array.from({ length: 6 }, () =>
        q.reserveWorkspaceUsage({
          organizationId: org,
          userId: user,
          event: "chat_message",
          limit: 10,
          quantity: 1,
        })
      )
    );
    expect(burstOne.filter((r) => r.allowed)).toHaveLength(2);
    expect(await units()).toBe(10);
    // An invalid quantity is charged as one unit, never zero or negative.
    for (const quantity of [0, -3, 1.5, Number.NaN]) {
      const other = randomUUID();
      await admin`INSERT INTO "Organization" (id) VALUES (${other})`;
      await q.reserveWorkspaceUsage({
        organizationId: other,
        userId: user,
        event: "chat_message",
        limit: 5,
        quantity,
      });
      expect(
        Number(
          (
            await admin`SELECT sum(quantity)::int AS n FROM "UsageEvent" WHERE "organizationId" = ${other}`
          )[0].n
        )
      ).toBe(1);
    }
  });

  it("a cheaper fallback lowers its own reservation, never raises it, and never touches another workspace", async () => {
    const org = randomUUID();
    const other = randomUUID();
    await admin`INSERT INTO "Organization" (id) VALUES (${org}), (${other})`;
    const r = await q.reserveWorkspaceUsage({
      organizationId: org,
      userId: user,
      event: "chat_message",
      limit: 100,
      quantity: 27,
    });
    expect(r.allowed).toBe(true);
    if (!r.allowed) {
      return;
    }
    const qty = async () =>
      Number(
        (
          await admin`SELECT quantity FROM "UsageEvent" WHERE id = ${r.reservationId}`
        )[0].quantity
      );
    await q.lowerWorkspaceUsageReservation({
      reservationId: r.reservationId,
      organizationId: other,
      quantity: 1,
    });
    expect(await qty()).toBe(27);
    await q.lowerWorkspaceUsageReservation({
      reservationId: r.reservationId,
      organizationId: org,
      quantity: 40,
    });
    expect(await qty()).toBe(27);
    await q.lowerWorkspaceUsageReservation({
      reservationId: r.reservationId,
      organizationId: org,
      quantity: 0,
    });
    expect(await qty()).toBe(27);
    await q.lowerWorkspaceUsageReservation({
      reservationId: r.reservationId,
      organizationId: org,
      quantity: 1,
    });
    expect(await qty()).toBe(1);
  });

  it("a zero limit (free plan agent runs) never reserves", async () => {
    const results = await burst(orgB, "agent_run", 0, 5);
    expect(results.every((r) => !r.allowed)).toBe(true);
    expect(await count(orgB, "agent_run")).toBe(0);
  });
});
