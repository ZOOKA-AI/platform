import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ pg: null as PGlite | null }));
vi.mock("@/lib/db/queries", () => ({
  db: {
    transaction(work: (tx: unknown) => Promise<unknown>) {
      if (!state.pg) {
        throw new Error("database not ready");
      }
      return drizzle(state.pg).transaction((tx) =>
        work({ execute: async (query: SQL) => (await tx.execute(query)).rows })
      );
    },
  },
}));

import { chargeAllowanceThenCredits as charge } from "@/lib/db/wallet-charge";

const org = "00000000-0000-4000-8000-000000000001";
const req = { organizationId: org, weighted: 30_000, key: "usage:one" };
let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  state.pg = pg;
  await pg.exec(`
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    INSERT INTO "Organization" VALUES ('${org}');
  `);
  for (const file of ["0056_runtime_own_tables", "0077_credit_ledger"]) {
    await pg.exec(
      readFileSync(`lib/db/migrations/pending/${file}.sql`, "utf8")
    );
  }
});

beforeEach(async () => {
  vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "1000");
  await pg.exec(`
    TRUNCATE "CreditLedger", token_wallets;
    INSERT INTO token_wallets(organization_id,plan,weighted_remaining) VALUES ('${org}', 'test', 30000);
    INSERT INTO "CreditLedger" ("organizationId",kind,credits,"idempotencyKey")
    VALUES ('${org}', 'topup', 60, 'fixture');
  `);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

async function balances() {
  const rows = await pg.query(`
    SELECT weighted_remaining::int AS allowance,
      (SELECT SUM(credits)::int FROM "CreditLedger") AS credits,
      (SELECT COUNT(*)::int FROM "CreditLedger") AS receipts FROM token_wallets
  `);
  return rows.rows[0];
}

test("the request that exhausts the plan cannot fall through to a second paid debit", async () => {
  expect(await charge(req)).toEqual({
    ok: true,
    source: "allowance",
    remaining: 0,
  });
  expect(await charge(req)).toEqual({
    ok: true,
    source: "allowance",
    remaining: 0,
    duplicate: true,
  });
  expect(await charge({ ...req, weighted: 30_001 })).toMatchObject({
    ok: false,
  });
  expect(await balances()).toEqual({ allowance: 0, credits: 60, receipts: 2 });
});

test("a credit receipt survives renewal and a changed rate", async () => {
  await pg.exec("UPDATE token_wallets SET weighted_remaining=0");
  expect(await charge(req)).toEqual({
    ok: true,
    source: "credits",
    credits: 30,
    creditBalance: 30,
  });
  await pg.exec("UPDATE token_wallets SET weighted_remaining=40000");
  vi.stubEnv("CREDITS_PER_MILLION_WEIGHTED", "");
  expect(await charge(req)).toEqual({
    ok: true,
    source: "credits",
    credits: 30,
    creditBalance: 30,
    duplicate: true,
  });
  expect(await balances()).toEqual({
    allowance: 40_000,
    credits: 30,
    receipts: 2,
  });
});

test("invalid or unavailable funds do not create a receipt", async () => {
  for (const key of ["", " ", "x".repeat(201), "fixture"]) {
    expect(await charge({ ...req, key })).toMatchObject({ ok: false });
  }
  expect(await charge({ ...req, weighted: 70_000 })).toEqual({
    ok: false,
    remaining: 30_000,
    creditBalance: 60,
  });
  expect(await balances()).toEqual({
    allowance: 30_000,
    credits: 60,
    receipts: 1,
  });
});

test("failed receipt write rolls the plan debit back", async () => {
  await pg.exec(
    'ALTER TABLE "CreditLedger" ADD CONSTRAINT stop_write CHECK (credits > 0)'
  );
  try {
    await expect(charge(req)).rejects.toThrow();
    expect(await balances()).toEqual({
      allowance: 30_000,
      credits: 60,
      receipts: 1,
    });
  } finally {
    await pg.exec('ALTER TABLE "CreditLedger" DROP CONSTRAINT stop_write');
  }
});

test("a global key in another workspace refuses without committing a debit", async () => {
  const other = "00000000-0000-4000-8000-000000000002";
  await pg.exec(`INSERT INTO "Organization" VALUES ('${other}');
    INSERT INTO "CreditLedger" ("organizationId",kind,credits,"idempotencyKey") VALUES ('${other}','topup',10,'usage:one');`);
  const before = await balances();
  expect(await charge(req)).toMatchObject({ ok: false });
  expect(await balances()).toEqual(before);
});

test("replay skips next-period initialization even when the balance reached zero", async () => {
  const prepareAllowance = vi.fn().mockResolvedValue(undefined);
  await charge({ ...req, prepareAllowance });
  prepareAllowance.mockRejectedValueOnce(new Error("unexpected renewal"));
  expect(await charge({ ...req, prepareAllowance })).toMatchObject({
    ok: true,
    duplicate: true,
  });
  expect(prepareAllowance).toHaveBeenCalledTimes(1);
});
