import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applySettingsMigration } from "../../scripts/release/settings-migration.mjs";

const files = [
  "pending/0091_password_factor.sql",
  "pending/0092_account_profile.sql",
];
const db = new PGlite();
const user = "10000000-0000-4000-8000-000000000001";
const read = (file: string) =>
  readFileSync(`lib/db/migrations/${file}`, "utf8");

function apply(file: string, drift = "") {
  return db.transaction(async (tx) => {
    if (drift) {
      await tx.exec(drift);
    }
    return applySettingsMigration(
      {
        unsafe: async (query: string) =>
          (await tx.exec(query)).at(-1)?.rows ?? [],
      },
      `lib/db/migrations/${file}`,
      read(file)
    );
  });
}

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE ROLE service_role; CREATE ROLE engineer_ro;
    CREATE TABLE public."User" (id uuid PRIMARY KEY);
    INSERT INTO public."User" VALUES ('${user}');
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO engineer_ro;`);
  for (const file of files) {
    if ((await apply(file)) !== "applied") {
      throw new Error(`Initial migration did not apply: ${file}`);
    }
  }
  await db.exec(`
    INSERT INTO public.account_password_factor VALUES ('${user}', 'fixture', 'test-only', 42);
    INSERT INTO public.account_profile VALUES ('${user}', 'Test', '');`);
}, 60_000);
afterAll(async () => {
  await db.close();
});

it("removes inherited grants on new settings tables without changing schema defaults", async () => {
  const { rows } = await db.query(`
    SELECT count(*)::int AS protected
    FROM pg_class c WHERE c.oid IN ('public.account_password_factor'::regclass, 'public.account_profile'::regclass)
      AND c.relrowsecurity
      AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.grantee <> c.relowner)
      AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      AND NOT has_table_privilege('engineer_ro', c.oid, 'SELECT')`);
  expect(rows).toEqual([{ protected: 2 }]);
  await db.exec("CREATE TABLE public.unrelated (id int)");
  const defaults = await db.query(`
    SELECT has_table_privilege('service_role', 'public.unrelated', 'INSERT') AS service_write,
      has_table_privilege('engineer_ro', 'public.unrelated', 'SELECT') AS engineer_read`);
  expect(defaults.rows).toEqual([{ service_write: true, engineer_read: true }]);
});

it("verifies an existing installation without changing enrolled factors or profiles", async () => {
  for (const file of files) {
    expect(await apply(file)).toBe("verified");
  }
  const { rows } = await db.query(`
    SELECT count(*)::int AS retained
    FROM public.account_password_factor f JOIN public.account_profile p USING (user_id)
    WHERE f.envelope = 'fixture' AND f.recovery_hash = 'test-only' AND f.last_step = 42
      AND p.display_name = 'Test' AND p.photo = ''`);
  expect(rows).toEqual([{ retained: 1 }]);
});

it.each([
  [
    files[0],
    "ALTER TABLE public.account_password_factor ALTER COLUMN last_step DROP NOT NULL",
  ],
  [
    files[1],
    "ALTER TABLE public.account_profile ALTER COLUMN display_name TYPE varchar(60)",
  ],
  [
    files[0],
    "ALTER TABLE public.account_password_factor DISABLE ROW LEVEL SECURITY",
  ],
  [files[1], "GRANT SELECT ON public.account_profile TO anon"],
  [files[0], "GRANT SELECT ON public.account_password_factor TO service_role"],
  [files[1], "GRANT SELECT ON public.account_profile TO engineer_ro"],
  [
    files[1],
    `ALTER TABLE public.account_profile RENAME TO prior_profile;
     CREATE ROLE unexpected_reader;
     ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO unexpected_reader`,
  ],
  [
    files[0],
    "GRANT SELECT (envelope) ON public.account_password_factor TO authenticated",
  ],
  [files[1], "GRANT UPDATE ON public.account_profile TO PUBLIC"],
  [
    files[1],
    "ALTER TABLE public.account_profile DROP CONSTRAINT account_profile_photo_check",
  ],
  [
    files[0],
    "ALTER TABLE public.account_password_factor DROP CONSTRAINT account_password_factor_user_id_fkey",
  ],
])(
  "rejects drift in %s and rolls the transaction back: %s",
  async (file, drift) => {
    await expect(apply(file, drift)).rejects.toThrow(
      "settings_migration_incompatible"
    );
    expect(await apply(file)).toBe("verified");
  }
);

it("never bypasses unrelated migrations or an edited settings file", async () => {
  expect(await applySettingsMigration({}, "pending/other.sql", "")).toBeNull();
  await expect(
    applySettingsMigration({}, files[0], `${read(files[0])} `)
  ).rejects.toThrow("settings_migration_source_changed");
});
