import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { test, vi } from "vitest";
import {
  attachDomain,
  claimOffer,
  loadSite,
  receipt,
  replaceSite,
  storeOffer,
} from "@/lib/db/projects";

vi.mock("@/lib/db/pool-lifecycle", () => ({
  holdUntilIdle: vi.fn(),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/connection-policy", () => ({
  primaryDatabaseUrl: () => "test-only",
}));
vi.mock("@/lib/db/tls-options.mjs", () => ({ postgresTlsOptions: () => ({}) }));
const begin = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
vi.mock("postgres", () => ({ default: () => Object.assign(query, { begin }) }));

test("database rejects wrong workspace, duplicate domain, replacement and active-site edits", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "Project" ("templateConfig" json,"id" text PRIMARY KEY, "organizationId" text NOT NULL, "customDomain" text, "updatedAt" timestamptz, name text,subdomain text,status text);
 INSERT INTO "Project" ("id","organizationId",status) VALUES ('one','a','CREATING'),('two','b','CREATING'),('live','a','ACTIVE');`);
    query.mockImplementation(
      async (parts: TemplateStringsArray, ...args: unknown[]) => {
        const statement = parts.reduce(
          (sql, part, index) => `${sql}$${index}${part}`
        );
        return (await db.query(statement, args)).rows;
      }
    );
    begin.mockImplementation((work) =>
      db.transaction((tx) =>
        work(async (parts: TemplateStringsArray, ...args: unknown[]) => {
          const query = parts.reduce(
            (sql, part, index) => `${sql}$${index}${part}`
          );
          return (await tx.query(query, args)).rows;
        })
      )
    );
    assert.equal(await replaceSite("a", "one", 0, { version: 1 }), true);
    assert.equal(await replaceSite("a", "one", 0, { version: 1 }), false);
    assert.equal(await storeOffer("a", "one", { price: "10" }), true);
    assert.equal(await claimOffer("a", "one", "key", { price: "11" }), false);
    assert.equal(await claimOffer("a", "one", "key", { price: "10" }), true);
    assert.equal(await storeOffer("a", "live", { price: "10" }), true);
    assert.equal(await claimOffer("a", "live", "key", { price: "10" }), false);
    assert.equal(
      await receipt("a", "one", "key", { status: "confirmed" }),
      true
    );
    assert.deepEqual((await loadSite("a", "one"))?.state, { version: 1 });
    assert.equal(await attachDomain("one", "b", "example.com"), null);
    assert.equal(await attachDomain("live", "a", "example.com"), null);
    const saved = await attachDomain("one", "a", "example.com");
    assert.equal(saved?.customDomain, "example.com");
    assert.equal(saved?.status, "CREATING");
    assert.equal(await attachDomain("one", "a", "second.com"), null);
    assert.equal(await attachDomain("two", "b", "example.com"), null);
  } finally {
    await db.close();
  }
}, 30_000);
