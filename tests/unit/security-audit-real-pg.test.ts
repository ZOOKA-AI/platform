import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { CHECKS, runAudit } from "../../scripts/release/security-audit.mjs";

const url = process.env.ZOOKA_TEST_PG_ADMIN;
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;
afterAll(async () => sql?.end({ timeout: 5 }));

describe.skipIf(!url)("security audit script on a real PostgreSQL", () => {
  it("runs every check read-only and prints one line per check", async () => {
    const lines: string[] = [];
    const failed = await runAudit(sql, (line: string) => lines.push(line));
    expect(failed).toBe(0);
    expect(lines).toHaveLength(Object.keys(CHECKS).length);
    for (const line of lines) expect(line).toMatch(/^AUDIT \w+ \{"count":\d+,"items":\[.*\]\}$/);
  });

  it("its transaction cannot write", async () => {
    await expect(
      sql?.begin("read only", (tx) => tx.unsafe("create table audit_should_not_exist (id int)"))
    ).rejects.toThrow(/read-only transaction/);
  });
});
