import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/db/pool-lifecycle", () => ({
  holdUntilIdle: () => undefined,
  poolLifecycleOptions: () => ({}),
}));

import { CREDIT_PACKS, creditsForUsd } from "@/lib/saas/credit-packs";
import {
  creditBalance,
  grantCredits,
  holdCredits,
  refundCredits,
  settleHold,
  spendCredits,
  useCreditsDatabase,
} from "@/lib/saas/credits";

/**
 * The ledger against a real PostgreSQL: the guarantees live in the database (unique keys,
 * sign checks, an advisory lock), so a mock would prove nothing.
 */
const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const ready = Boolean(ADMIN);

const ORG = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

let admin: ReturnType<typeof postgres>;

describe("credit packs", () => {
  test("100 credits per dollar for every pack the owner approved for testing", () => {
    expect(
      CREDIT_PACKS.map((pack) => [pack.usd, creditsForUsd(pack.usd)])
    ).toEqual([
      [5, 500],
      [10, 1000],
      [15, 1500],
      [20, 2000],
      [30, 3000],
      [50, 5000],
      [100, 10_000],
    ]);
    expect(creditsForUsd(0)).toBe(0);
    expect(creditsForUsd(-5)).toBe(0);
  });
});

describe.skipIf(!ready)("credit ledger on PostgreSQL", () => {
  beforeAll(async () => {
    admin = postgres(ADMIN as string, {
      max: 4,
      prepare: false,
      onnotice: () => undefined,
    });
    await admin.unsafe(`
      CREATE TABLE IF NOT EXISTS "User" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid());
      CREATE TABLE IF NOT EXISTS "Organization" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "name" text NOT NULL DEFAULT 'x');
    `);
    const migration = readFileSync(
      join(process.cwd(), "lib/db/migrations/pending/0077_credit_ledger.sql"),
      "utf8"
    );
    await admin.unsafe(migration);
    await admin.unsafe(migration); // applied twice: idempotent
    await admin`INSERT INTO "Organization" ("id", "name") VALUES (${ORG}, 'credits-a'), (${OTHER}, 'credits-b') ON CONFLICT DO NOTHING`;
    await admin`DELETE FROM "CreditLedger" WHERE "organizationId" IN (${ORG}, ${OTHER})`;
    useCreditsDatabase(ADMIN as string);
  });

  afterAll(async () => {
    await admin`DELETE FROM "CreditLedger" WHERE "organizationId" IN (${ORG}, ${OTHER})`;
    await admin.end();
  });

  test("a top-up is granted once per Stripe key, however often the webhook retries", async () => {
    const first = await grantCredits({
      organizationId: ORG,
      credits: 1000,
      key: "topup:cs_test_1",
    });
    const again = await grantCredits({
      organizationId: ORG,
      credits: 1000,
      key: "topup:cs_test_1",
    });
    expect(first).toMatchObject({ ok: true, duplicate: false, balance: 1000 });
    expect(again).toMatchObject({ ok: true, duplicate: true, balance: 1000 });
    expect(await creditBalance(ORG)).toBe(1000);
  });

  test("rejects a global key reused for a different workspace or operation", async () => {
    const key = "topup:cs_test_1";
    expect(
      await grantCredits({ organizationId: OTHER, credits: 1000, key })
    ).toMatchObject({ ok: false, reason: "key_conflict", balance: 0 });
    expect(
      await spendCredits({ organizationId: ORG, credits: 100, key })
    ).toMatchObject({ ok: false, reason: "key_conflict", balance: 1000 });
  });

  test("a spend larger than the balance is refused and writes nothing", async () => {
    const refused = await spendCredits({
      organizationId: ORG,
      credits: 5000,
      key: "spend:too-much",
    });
    expect(refused).toMatchObject({
      ok: false,
      reason: "insufficient",
      balance: 1000,
    });
    expect(await creditBalance(ORG)).toBe(1000);
  });

  test("twenty concurrent spends of 100 against 1000 never take more than the balance", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        spendCredits({
          organizationId: ORG,
          credits: 100,
          key: `spend:race:${index}`,
        })
      )
    );
    expect(results.filter((result) => result.ok).length).toBe(10);
    expect(await creditBalance(ORG)).toBe(0);
  });

  test("the same spend key is charged once", async () => {
    await grantCredits({
      organizationId: ORG,
      credits: 300,
      key: "topup:cs_test_2",
    });
    await spendCredits({
      organizationId: ORG,
      credits: 100,
      key: "spend:once",
    });
    const again = await spendCredits({
      organizationId: ORG,
      credits: 100,
      key: "spend:once",
    });
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(await creditBalance(ORG)).toBe(200);
  });

  test("a hold reserves, settle keeps what was used and releases the rest, once", async () => {
    const hold = await holdCredits({
      organizationId: ORG,
      credits: 150,
      holdKey: "run-1",
    });
    expect(hold).toMatchObject({ ok: true, balance: 50 });
    const settled = await settleHold({
      organizationId: ORG,
      holdKey: "run-1",
      used: 40,
    });
    expect(settled).toMatchObject({ ok: true, balance: 160, credits: 40 });
    const again = await settleHold({
      organizationId: ORG,
      holdKey: "run-1",
      used: 0,
    });
    expect(again).toMatchObject({
      ok: true,
      duplicate: true,
      credits: 0,
      settledCredits: 40,
    });
    expect(await creditBalance(ORG)).toBe(160);
  });

  test("a hold fully used closes without releasing anything", async () => {
    await holdCredits({ organizationId: ORG, credits: 60, holdKey: "run-2" });
    const settled = await settleHold({
      organizationId: ORG,
      holdKey: "run-2",
      used: 999,
    });
    expect(settled).toMatchObject({ ok: true, credits: 60, balance: 100 });
  });

  test("another workspace cannot settle a hold it does not own", async () => {
    await holdCredits({ organizationId: ORG, credits: 10, holdKey: "run-3" });
    const foreign = await settleHold({
      organizationId: OTHER,
      holdKey: "run-3",
      used: 0,
    });
    expect(foreign).toMatchObject({ ok: false, reason: "unknown_hold" });
    await settleHold({ organizationId: ORG, holdKey: "run-3", used: 0 });
  });

  test("a refund never takes the balance below zero, and is recorded once", async () => {
    const refund = await refundCredits({
      organizationId: ORG,
      credits: 500,
      key: "refund:ch_1",
    });
    expect(refund).toMatchObject({
      ok: true,
      credits: 100,
      shortfall: 400,
      balance: 0,
    });
    await grantCredits({
      organizationId: ORG,
      credits: 500,
      key: "topup:cs_test_3",
    });
    const retried = await refundCredits({
      organizationId: ORG,
      credits: 500,
      key: "refund:ch_1",
    });
    expect(retried).toMatchObject({ ok: true, duplicate: true });
    expect(await creditBalance(ORG)).toBe(500);
  });

  test("the database itself refuses a spend written with the wrong sign", async () => {
    await expect(
      admin`INSERT INTO "CreditLedger" ("organizationId", "kind", "credits", "idempotencyKey") VALUES (${ORG}, 'spend', 50, 'bad-sign')`
    ).rejects.toThrow();
    await expect(
      admin`INSERT INTO "CreditLedger" ("organizationId", "kind", "credits", "idempotencyKey") VALUES (${ORG}, 'topup', -50, 'bad-sign-2')`
    ).rejects.toThrow();
  });

  test("invalid amounts are refused before touching the database", async () => {
    expect(
      await grantCredits({ organizationId: ORG, credits: 1.5, key: "x" })
    ).toMatchObject({ ok: false, reason: "invalid" });
    expect(
      await spendCredits({ organizationId: ORG, credits: 0, key: "y" })
    ).toMatchObject({ ok: false, reason: "invalid" });
  });
});
