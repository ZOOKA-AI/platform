import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import plan from "../../docs/release/eu-preview-20261207/alignment-plan.json";
import { verifyPreviewSchema } from "../../scripts/audit/verify-preview-database.mjs";
import { applySettingsMigration } from "../../scripts/release/settings-migration.mjs";

const db = new PGlite();

const releaseRef = "codex/zooka-cleanup-v5-ci-only";

function buildProbe(env: Record<string, string | undefined>) {
  return spawnSync(
    process.execPath,
    ["scripts/audit/verify-preview-database.mjs", "--release-build"],
    { encoding: "utf8", env: { ...env, NODE_ENV: "test" } }
  );
}

it("keeps the EU network check out of production, local and other branch builds", () => {
  for (const env of [
    {},
    { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: releaseRef },
    { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "another-branch" },
  ]) {
    const result = buildProbe(env);
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe("");
  }
});

it.each([
  [undefined, "missing_preview_binding"],
  ["post-settings", "missing_preview_binding"],
  ["baseline", "invalid_schema_stage"],
] as const)(
  "fails closed for the release preview at stage %s",
  (stage, code) => {
    const result = buildProbe({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: releaseRef,
      TENANT_RLS_ENABLED: "on",
      PAID_GENERATION_ENABLED: "false",
      ...(stage ? { ZOOKA_PREVIEW_SCHEMA_STAGE: stage } : {}),
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toEqual({
      event: "preview_database_network_acceptance",
      phase: "configuration",
      result: "failed",
      code,
    });
  }
);

it("requires the V6 checks on the QA branch, without accepting the older stage", () => {
  const result = buildProbe({
    VERCEL_ENV: "preview",
    VERCEL_GIT_COMMIT_REF: "codex/zooka-v6-qa",
    ZOOKA_PREVIEW_SCHEMA_STAGE: "baseline",
    TENANT_RLS_ENABLED: "on",
    PAID_GENERATION_ENABLED: "false",
  });
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stderr)).toMatchObject({
    phase: "configuration",
    code: "missing_preview_binding",
  });
});

it("requires the dedicated reporter binding before any network access", () => {
  const value = (role: string, port: number) =>
    `postgresql://${role}.bylfizytgayoefuyliix:example@aws-1-eu-west-1.pooler.supabase.com:${port}/postgres?sslmode=verify-full`;
  const primary = value("zooka_primary", 6543);
  const result = buildProbe({
    VERCEL_ENV: "preview",
    VERCEL_GIT_COMMIT_REF: "codex/zooka-v6-qa",
    TENANT_RLS_ENABLED: "on",
    PAID_GENERATION_ENABLED: "false",
    DATABASE_URL: primary,
    POSTGRES_URL: primary,
    DATABASE_URL_TENANT: value("zooka_runtime", 6543),
    DATABASE_URL_SERVICE: value("zooka_service", 6543),
    DATABASE_URL_PLATFORM: value("zooka_platform", 5432),
  });
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stderr)).toMatchObject({
    phase: "configuration",
    code: "missing_preview_binding",
  });
});

beforeAll(async () => {
  const names = [
    ...plan.new_tables,
    ...plan.existing_shared_tables,
    ...plan.preserved_legacy_tables,
  ];
  await db.exec(`CREATE ROLE zooka_service LOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER;
    CREATE ROLE authenticated;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    ${names
      .map((name) => {
        const table = `public."${name.replaceAll('"', '""')}"`;
        return `CREATE TABLE ${table} (id uuid PRIMARY KEY); ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`;
      })
      .join("\n")}
    ALTER TABLE public."User" ADD COLUMN password text, ADD COLUMN email text;
    GRANT SELECT ON public."User" TO zooka_service;
    CREATE POLICY service_server_select ON public."User" FOR SELECT TO zooka_service USING (true);`);
}, 60_000);
afterAll(async () => {
  await db.close();
});

// Start each assertion at the reviewed baseline. Run the actual installer as
// the owner, then inspect only the catalog through the restricted server role.
function audit(count: 133 | 134 | 135 | 136, stage?: string, change = "") {
  return db.transaction(async (tx) => {
    if (count >= 134) {
      await tx.exec(`CREATE TABLE public.personal_integration_connection (id uuid);
        ALTER TABLE public.personal_integration_connection ENABLE ROW LEVEL SECURITY;`);
    }
    const files = ["0091_password_factor", "0092_account_profile"];
    for (const name of files.slice(0, Math.max(0, count - 134))) {
      const file = `pending/${name}.sql`;
      await applySettingsMigration(
        {
          unsafe: async (sql: string) =>
            (await tx.exec(sql)).at(-1)?.rows ?? [],
        },
        file,
        readFileSync(`lib/db/migrations/${file}`, "utf8")
      );
    }
    if (change) {
      await tx.exec(change);
    }
    await tx.exec("SET LOCAL ROLE zooka_service");
    const result = await verifyPreviewSchema(
      {
        unsafe: async (sql: string, params: string[]) =>
          (await tx.query(sql, params)).rows,
      },
      stage
    );
    await tx.rollback();
    return result;
  });
}

it("requires each reviewed EU schema by name and refuses partial settings", async () => {
  expect(await audit(133, "--baseline")).toBe(133);
  expect(await audit(134, "--pre-settings")).toBe(134);
  expect(await audit(136)).toBe(136);
  await expect(audit(136, "--v6")).rejects.toThrow("unexpected_preview_schema");
  expect(
    await audit(
      136,
      "--v6",
      "CREATE TABLE public.approval_alert_delivery (alert_key text); ALTER TABLE public.approval_alert_delivery ENABLE ROW LEVEL SECURITY;"
    )
  ).toBe(137);
  for (const count of [133, 134, 135] as const) {
    await expect(audit(count)).rejects.toThrow("unexpected_preview_schema");
  }
  await expect(audit(136, "--pre-settings")).rejects.toThrow(
    "unexpected_preview_schema"
  );
  await expect(audit(136, "--other")).rejects.toThrow("invalid_schema_stage");
});

it.each([
  'DROP POLICY service_server_select ON public."User"',
  'CREATE POLICY deny_read ON public."User" AS RESTRICTIVE FOR SELECT TO PUBLIC USING (false)',
  'REVOKE SELECT ON public."User" FROM zooka_service',
  'REVOKE SELECT ON public."User" FROM zooka_service; GRANT SELECT(id, password) ON public."User" TO zooka_service',
  "REVOKE USAGE ON SCHEMA public FROM PUBLIC",
  "GRANT zooka_service TO authenticated",
  "ALTER TABLE public.personal_integration_connection RENAME TO unexpected",
  "ALTER TABLE public.account_password_factor DISABLE ROW LEVEL SECURITY",
  "GRANT SELECT ON public.account_profile TO PUBLIC",
  "GRANT DELETE ON public.account_profile TO zooka_service WITH GRANT OPTION",
  "REVOKE DELETE ON public.account_password_factor FROM zooka_service",
  "GRANT UPDATE (envelope) ON public.account_password_factor TO zooka_service",
  "REVOKE UPDATE (photo) ON public.account_profile FROM zooka_service",
  "ALTER POLICY zooka_settings_actor ON public.account_password_factor USING (true)",
  "CREATE POLICY extra ON public.account_profile USING (true)",
])("rejects Preview drift and rolls the fixture back: %s", async (change) => {
  await expect(audit(136, "--post-settings", change)).rejects.toThrow(
    /unexpected_preview_schema|unsafe_settings_access/
  );
});
