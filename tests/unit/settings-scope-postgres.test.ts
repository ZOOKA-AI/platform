import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { hashSync } from "bcrypt-ts";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  checkPasswordFactor,
  factorState,
  manageFactor,
} from "@/lib/auth/password-factor";
import { loadProfile, writeProfile } from "@/lib/settings/profile-action";
import { applySettingsMigration } from "../../scripts/release/settings-migration.mjs";

// RFC 6238 test seed. Keep recovery codes and encryption keys random.
vi.mock("node:crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:crypto")>();
  return {
    ...real,
    randomBytes: (size: number) =>
      size === 20
        ? Buffer.from("12345678901234567890")
        : real.randomBytes(size),
  };
});
const state = vi.hoisted(() => ({ caller: "", db: null as unknown }));
vi.mock("@/lib/db/queries", () => ({ adminDb: () => state.db }));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    user: { id: state.caller, type: "regular" },
  }),
}));

const pg = new PGlite();
const a = "10000000-0000-4000-8000-000000000001";
const b = "10000000-0000-4000-8000-000000000002";
const password = randomBytes(24).toString("hex");
const factors = "pending/0091_password_factor.sql";
const profiles = "pending/0092_account_profile.sql";

function apply(file: string, drift = "") {
  const contents = readFileSync(`lib/db/migrations/${file}`, "utf8");
  return pg.transaction(async (tx) => {
    if (drift) {
      await tx.exec(drift);
    }
    return applySettingsMigration(
      { unsafe: async (q: string) => (await tx.exec(q)).at(-1)?.rows ?? [] },
      file,
      contents
    );
  });
}

beforeAll(async () => {
  vi.stubEnv(
    "WORKSPACE_SECRETS_ENCRYPTION_KEY",
    randomBytes(32).toString("base64")
  );
  const db = drizzle(pg);
  const normalize = (handle: Pick<typeof db, "execute">) => ({
    execute: async (query: Parameters<typeof db.execute>[0]) =>
      (await handle.execute(query)).rows,
  });
  state.db = {
    ...normalize(db),
    select: db.select.bind(db),
    transaction: <T>(fn: (tx: ReturnType<typeof normalize>) => Promise<T>) =>
      db.transaction((tx) => fn(normalize(tx))),
  };
  await pg.exec(`
    CREATE ROLE zooka_service LOGIN NOINHERIT;
    CREATE ROLE zooka_runtime LOGIN NOINHERIT;
    CREATE ROLE zooka_primary LOGIN NOINHERIT;
    CREATE ROLE zooka_platform LOGIN NOINHERIT;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public."User" (id uuid PRIMARY KEY,password text);
    ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public."User" TO zooka_service;
    CREATE POLICY service_server_select ON public."User" FOR SELECT TO zooka_service USING (true);
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;`);
  await pg.query('INSERT INTO "User" VALUES ($1, $3), ($2, $3)', [
    a,
    b,
    hashSync(password, 4),
  ]);
  for (const file of [factors, profiles]) {
    if ((await apply(file)) !== "applied") {
      throw new Error("Settings fixture did not install");
    }
  }
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await pg.exec(
    "RESET ROLE; DELETE FROM public.account_profile; DELETE FROM public.account_password_factor"
  );
});

it("allows only the signed-in profile and clears the transaction scope", async () => {
  await pg.exec("SET ROLE zooka_service");
  state.caller = a;
  const data = { name: "علي", photo: "" };
  expect(await writeProfile(a, { ...data, name: "قبل" })).toBeTruthy();
  expect(await writeProfile(a, data)).toEqual(data);
  expect(await loadProfile(a)).toEqual(data);
  expect(
    (await pg.query("SELECT user_id FROM public.account_profile")).rows
  ).toEqual([]);
  state.caller = b;
  expect(await loadProfile(a)).toBeNull();
  expect(await writeProfile(a, { name: "", photo: "" })).toBeNull();
  expect(await loadProfile(b)).toEqual({ name: "", photo: "" });
  await pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('zooka.settings_user',$1,true)", [b]);
    expect(
      (
        await tx.query(
          "UPDATE public.account_profile SET display_name='modified' RETURNING user_id"
        )
      ).rows
    ).toEqual([]);
  });
  state.caller = a;
  expect(await loadProfile(a)).toEqual(data);
  expect(await writeProfile(a, { name: "", photo: "" })).toBeTruthy();
  expect(await loadProfile(a)).toEqual({ name: "", photo: "" });
});

it("enforces enrollment, atomic replay protection and recovery as the restricted service", async () => {
  await pg.exec("SET ROLE zooka_service");
  const now = vi.spyOn(Date, "now").mockReturnValue(59_000);
  expect(await factorState(a)).toBe("disabled");
  expect(await checkPasswordFactor(a, "")).toBe(true);
  const setup = await manageFactor(a, "begin", password, "", "");
  if (setup?.state !== "setup") {
    throw new Error("setup failed");
  }
  expect(
    await manageFactor(a, "enable", password, "287082", setup.proof)
  ).toEqual({ state: "enabled" });
  expect(await factorState(a)).toBe("enabled");
  expect(await checkPasswordFactor(a, "")).toBe(false);
  expect(
    await manageFactor(b, "disable", password, setup.recovery, "")
  ).toBeNull();
  expect(
    (await pg.query("SELECT user_id FROM public.account_password_factor")).rows
  ).toEqual([]);
  await pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('zooka.settings_user',$1,true)", [b]);
    expect(
      (await tx.query("SELECT user_id FROM public.account_password_factor"))
        .rows
    ).toEqual([]);
    expect(
      (
        await tx.query(
          "DELETE FROM public.account_password_factor RETURNING user_id"
        )
      ).rows
    ).toEqual([]);
  });
  now.mockReturnValue(1_111_111_109_000);
  expect(await checkPasswordFactor(a, "081804")).toBe(true);
  expect(await checkPasswordFactor(a, "081804")).toBe(false);
  expect(await checkPasswordFactor(a, setup.recovery)).toBe(true);
  expect(await factorState(a)).toBe("disabled");
});

it.each([
  "ALTER POLICY zooka_settings_actor ON public.account_password_factor USING (false)",
  "DROP POLICY zooka_settings_actor ON public.account_password_factor",
])("keeps password login closed after policy drift: %s", async (drift) => {
  await pg.query(
    "INSERT INTO public.account_password_factor VALUES ($1, 'fixture', 'test-only', 42)",
    [a]
  );
  await pg.exec(`${drift}; SET ROLE zooka_service`);
  try {
    await expect(checkPasswordFactor(a, "")).rejects.toThrow(
      "factor_store_unavailable"
    );
  } finally {
    await pg.exec(
      `RESET ROLE;
      DROP POLICY IF EXISTS zooka_settings_actor ON public.account_password_factor;
      CREATE POLICY zooka_settings_actor ON public.account_password_factor FOR ALL TO zooka_service
      USING (user_id::text = pg_catalog.current_setting('zooka.settings_user',true))`
    );
  }
});

it("keeps direct and inherited privileges away from non-service roles", async () => {
  const { rows } = await pg.query(`
    SELECT rolname FROM pg_roles CROSS JOIN pg_class
    WHERE rolname IN ('anon','authenticated','service_role','zooka_runtime','zooka_primary','zooka_platform')
    AND relname IN ('account_profile','account_password_factor')
    AND (has_any_column_privilege(pg_roles.oid,pg_class.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_table_privilege(pg_roles.oid,pg_class.oid,'DELETE,TRUNCATE,TRIGGER'))`);
  expect(rows).toEqual([]);
});

it.each([
  [
    factors,
    "GRANT UPDATE(envelope) ON public.account_password_factor TO zooka_service",
  ],
  [
    profiles,
    "GRANT UPDATE(user_id) ON public.account_profile TO zooka_service",
  ],
  [
    factors,
    "DROP POLICY zooka_settings_actor ON public.account_password_factor",
  ],
  [
    profiles,
    "ALTER POLICY zooka_settings_actor ON public.account_profile USING (true)",
  ],
])(
  "rejects drift and verifies the original permissions for %s after rollback: %s",
  async (file, drift) => {
    await expect(apply(file, drift)).rejects.toThrow(
      "settings_migration_incompatible"
    );
    expect(await apply(file)).toBe("verified");
  }
);

it.each([
  "GRANT zooka_service TO authenticated",
  "GRANT CREATE ON SCHEMA public TO zooka_service",
  "ALTER ROLE zooka_service INHERIT",
  'ALTER TABLE public."User" DISABLE ROW LEVEL SECURITY',
  'DROP POLICY service_server_select ON public."User"',
  'REVOKE SELECT ON public."User" FROM zooka_service',
])("rejects unexpected bootstrap role authority: %s", async (drift) => {
  await expect(apply(factors, drift)).rejects.toThrow(
    "settings_service_unsafe"
  );
  expect(await apply(factors)).toBe("verified");
});
