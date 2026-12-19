import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { describe, expect, it } from "vitest";

const ROUTE = readFileSync(
  join(process.cwd(), "app/api/admin/migrate/route.ts"),
  "utf8"
);

/**
 * The migrate route re-runs idempotent DDL after deploys. Unbounded, one ALTER waiting for an
 * ACCESS EXCLUSIVE lock queued every later query on that table (production: /admin and
 * /workspace/home stalled for up to 120s).
 */
describe("admin migrate route never queues the site behind a lock", () => {
  it("runs every statement through the bounded runner, in its own transaction", () => {
    expect(ROUTE).toMatch(/await runBounded\(statement\)/);
    expect(ROUTE).not.toMatch(
      /for \(const statement of statements\) \{\s*await db\.execute/
    );
    expect(ROUTE).toMatch(
      /SET LOCAL lock_timeout = '\$\{MIGRATE_LOCK_TIMEOUT\}'/
    );
    expect(ROUTE).toMatch(/const MIGRATE_LOCK_TIMEOUT = "3s"/);
  });

  const admin = process.env.ZOOKA_TEST_PG_ADMIN;
  it("a held lock makes the DDL give up in seconds while readers keep going", {
    skip: !admin,
  }, async () => {
    const holder = postgres(admin as string, { max: 1 });
    const ddl = postgres(admin as string, { max: 1 });
    const reader = postgres(admin as string, { max: 1 });
    try {
      await holder`CREATE TABLE IF NOT EXISTS lock_probe (id int)`;
      let release!: () => void;
      const held = new Promise<void>((r) => {
        release = r;
      });
      const holding = holder.begin(async (tx) => {
        await tx`SELECT * FROM lock_probe`; // ACCESS SHARE, like a stuck reader
        await held;
      });
      await new Promise((r) => setTimeout(r, 100));

      const started = Date.now();
      const attempt = ddl.begin(async (tx) => {
        await tx.unsafe("SET LOCAL lock_timeout = '1s'");
        await tx.unsafe(
          "ALTER TABLE lock_probe ADD COLUMN IF NOT EXISTS x int"
        );
      });
      // While the DDL waits, a new reader is queued behind it; once it gives up the reader proceeds.
      const readerDone = reader`SELECT count(*) FROM lock_probe`;
      await expect(attempt).rejects.toThrow(/lock timeout/);
      expect(Date.now() - started).toBeLessThan(5000);
      await expect(readerDone).resolves.toBeTruthy();

      release();
      await holding;
    } finally {
      await holder`DROP TABLE IF EXISTS lock_probe`.catch(() => undefined);
      await Promise.all([holder.end(), ddl.end(), reader.end()]);
    }
  });
});

describe("admin migrate route plans by default and applies only on approval", () => {
  it("runs DDL only for named steps with confirm=APPLY", () => {
    expect(ROUTE).toMatch(
      /requested\.length > 0 && body\?\.confirm === "APPLY" \? "apply" : "plan"/
    );
    expect(ROUTE).toMatch(/if \(mode === "apply"\) \{/);
    expect(ROUTE).toMatch(/for \(const name of requested\)/);
    expect(ROUTE).not.toMatch(
      /for \(const \[name, statements\] of Object\.entries\(TABLES\)\)/
    );
  });
  it("rejects unknown steps, serialises applies and audits every authorised call", () => {
    expect(ROUTE).toMatch(/error: "unknown_steps"/);
    expect(ROUTE).toMatch(
      /pg_try_advisory_xact_lock\(hashtextextended\('zooka\.admin\.migrate', 0\)\)/
    );
    expect(ROUTE).toMatch(/status: 409/);
    expect(ROUTE).toMatch(/action: `schema\.migrate\.\$\{mode\}`/);
  });
});
