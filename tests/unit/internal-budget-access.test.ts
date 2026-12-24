import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type postgres from "postgres";
import { expect, test } from "vitest";
import { realtimeLedgerCanTrackCalls } from "@/lib/live/realtime-deadline-worker";

test("the internal budget denies runtime access and permits finance settlement only", async () => {
  const db = new PGlite();
  const migration = readFileSync(
    "lib/db/migrations/pending/0078_internal_execution_budget.sql",
    "utf8"
  );
  const reserve = `
    INSERT INTO public."InternalExecutionBudget"
      ("operationId", "month", "service", "maxDurationMs", "reservedMicros")
    VALUES (gen_random_uuid(), DATE '2026-12-01', 'live', 1000, 1000)
  `;
  try {
    await db.exec("CREATE ROLE zooka_runtime; CREATE ROLE zooka_app");
    await db.exec(migration);
    await db.exec(migration);

    await db.exec("SET ROLE zooka_runtime");
    await expect(
      db.query('SELECT * FROM public."InternalExecutionBudget"')
    ).rejects.toThrow("permission denied");
    await expect(db.query(reserve)).rejects.toThrow("permission denied");
    const sql = (async (parts: TemplateStringsArray) =>
      (await db.query(parts.join(""))).rows) as unknown as postgres.Sql;
    await expect(realtimeLedgerCanTrackCalls(sql)).resolves.toBe(false);

    await db.exec("RESET ROLE; SET ROLE zooka_finance");
    await expect(realtimeLedgerCanTrackCalls(sql)).resolves.toBe(true);
    const { rows } = await db.query<{ operationId: string }>(
      `${reserve} RETURNING "operationId"`
    );
    await expect(
      db.query(
        'UPDATE public."InternalExecutionBudget" SET "actualMicros" = 900 WHERE "operationId" = $1 RETURNING "actualMicros"',
        [rows[0].operationId]
      )
    ).resolves.toMatchObject({ rows: [{ actualMicros: 900 }] });
    await expect(
      db.query('DELETE FROM public."InternalExecutionBudget"')
    ).rejects.toThrow("permission denied");

    await db.exec(
      'RESET ROLE; REVOKE UPDATE ("liveEndedAt") ON public."InternalExecutionBudget" FROM zooka_finance; SET ROLE zooka_finance'
    );
    await expect(realtimeLedgerCanTrackCalls(sql)).resolves.toBe(false);
  } finally {
    await db.close();
  }
});
