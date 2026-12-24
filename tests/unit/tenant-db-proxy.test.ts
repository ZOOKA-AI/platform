import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// lib/db/* are server-only; the guard module is stubbed so this test can import them.
vi.mock("server-only", () => ({}));

import { db } from "@/lib/db/queries";
import { runInTenantTransaction } from "@/lib/db/tenant-client";

/**
 * Proves the shared `db` handle resolves to the request's tenant transaction.
 *
 * If the proxy were bypassed, every query here would run on the owner connection
 * and the counts would be identical for both organisations. The test therefore
 * fails loudly on the exact regression it exists to catch.
 */
const ready =
  Boolean(process.env.DATABASE_URL) &&
  Boolean(process.env.DATABASE_URL_TENANT) &&
  process.env.TENANT_RLS_ENABLED === "on";

async function chatCount(): Promise<number> {
  const rows = (await db.execute(
    sql`select count(*)::int as n from "Chat"`
  )) as unknown as {
    n: number;
  }[];
  return rows[0]?.n ?? -1;
}

// Two throwaway workspaces, each with one user and one chat, created on the owner connection so the
// proof does not depend on whatever data the target database happens to hold. Removed afterwards.
const ORG_A = "0d1a7c3e-1111-4a11-8a11-000000000a01";
const ORG_B = "0d1a7c3e-2222-4b22-8b22-000000000b02";
const USER_A = "0d1a7c3e-1111-4a11-8a11-0000000000a1";
const USER_B = "0d1a7c3e-2222-4b22-8b22-0000000000b2";

async function cleanup() {
  await db.execute(
    sql`delete from "Chat" where "organizationId" in (${ORG_A}, ${ORG_B})`
  );
  await db.execute(sql`delete from "User" where id in (${USER_A}, ${USER_B})`);
  await db.execute(
    sql`delete from "Organization" where id in (${ORG_A}, ${ORG_B})`
  );
}

describe.skipIf(!ready)("db handle follows the tenant transaction", () => {
  beforeAll(async () => {
    await cleanup();
    await db.execute(
      sql`insert into "Organization" (id, name) values (${ORG_A}, 'isolation A'), (${ORG_B}, 'isolation B')`
    );
    await db.execute(
      sql`insert into "User" (id, email) values (${USER_A}, 'isolation-a@example.test'), (${USER_B}, 'isolation-b@example.test')`
    );
    await db.execute(sql`insert into "Chat" (id, "createdAt", "userId", title, "organizationId")
      values (gen_random_uuid(), now(), ${USER_A}, 'A only', ${ORG_A}),
             (gen_random_uuid(), now(), ${USER_B}, 'B only', ${ORG_B})`);
  });

  afterAll(cleanup);

  it("sees one tenant at a time through the shared handle", async () => {
    // Outside a transaction the handle is the owner connection, so it can see
    // every organisation and enumerate them for the assertions below.
    const orgs = [{ id: ORG_A }, { id: ORG_B }];
    const total =
      (
        (await db.execute(
          sql`select count(*)::int as n from "Chat" where "organizationId" in (${ORG_A}, ${ORG_B})`
        )) as unknown as { n: number }[]
      )[0]?.n ?? -1;
    expect(total).toBeGreaterThanOrEqual(2);

    const perOrg: number[] = [];
    for (const org of orgs) {
      perOrg.push(
        await runInTenantTransaction(
          { organizationId: org.id, userId: null },
          chatCount
        )
      );
    }

    // Each tenant sees exactly its own row, never the union.
    expect(perOrg).toEqual([1, 1]);
    // If the proxy were bypassed each transaction would see every row, so the
    // per-tenant numbers would exceed the total instead of accounting for it.
    expect(perOrg.reduce((a, b) => a + b, 0)).toBe(total);
  }, 30_000);

  it("cannot reach another tenant by id even when asked directly", async () => {
    const [first, second] = [ORG_A, ORG_B];

    const leaked = await runInTenantTransaction(
      { organizationId: first, userId: null },
      async () =>
        (await db.execute(
          sql`select count(*)::int as n from "Chat" where "organizationId" = ${second}`
        )) as unknown as { n: number }[]
    );

    expect(leaked[0]?.n).toBe(0);
  }, 30_000);
});
