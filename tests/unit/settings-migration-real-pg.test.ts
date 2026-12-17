import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, test } from "vitest";
import { applySettingsMigration } from "../../scripts/release/settings-migration.mjs";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

test(
  "settings replay preserves data and rejects grant drift on PostgreSQL",
  { skip: !inQueueGate, timeout: 30_000 },
  async () => {
    const { adminUrl } = await createGateQueueDatabase(
      "zooka_settings_replay_test"
    );
    const sql = postgres(adminUrl, { max: 1 });
    const user = "10000000-0000-4000-8000-000000000001";
    const factor = "lib/db/migrations/pending/0091_password_factor.sql";
    const profile = "lib/db/migrations/pending/0092_account_profile.sql";
    const files = [factor, profile] as const;
    function apply(file: (typeof files)[number], drift = false) {
      const contents = readFileSync(file, "utf8");
      return sql.begin(async (tx) => {
        if (drift && file === factor) {
          await tx`GRANT SELECT (envelope) ON public.account_password_factor TO zooka_runtime`;
        } else if (drift) {
          await tx`GRANT SELECT ON public.account_profile TO zooka_runtime`;
        }
        return applySettingsMigration(tx, file, contents);
      });
    }

    try {
      await sql`CREATE TABLE public."User" (id uuid PRIMARY KEY)`;
      await sql`INSERT INTO public."User" (id) VALUES (${user})`;
      for (const file of files) {
        expect(await apply(file)).toBe("applied");
      }
      await sql`INSERT INTO public.account_password_factor (user_id, envelope, recovery_hash, last_step)
              VALUES (${user}, 'fixture', 'test-only', 42)`;
      await sql`INSERT INTO public.account_profile (user_id, display_name, photo) VALUES (${user}, 'Test', '')`;
      for (const file of files) {
        expect(await apply(file)).toBe("verified");
      }

      for (const file of files) {
        await expect(apply(file, true)).rejects.toThrow(
          "settings_migration_incompatible"
        );
      }
      const [row] = await sql`SELECT count(*)::int AS retained,
        has_column_privilege('zooka_runtime', 'public.account_password_factor', 'envelope', 'SELECT') AS factor_read,
        has_table_privilege('zooka_runtime', 'public.account_profile', 'SELECT') AS profile_read
      FROM public.account_password_factor f JOIN public.account_profile p USING (user_id)
      WHERE f.user_id = ${user} AND f.envelope = 'fixture' AND f.recovery_hash = 'test-only'
        AND f.last_step = 42 AND p.display_name = 'Test' AND p.photo = ''`;
      expect(row).toEqual({
        retained: 1,
        factor_read: false,
        profile_read: false,
      });
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
);
