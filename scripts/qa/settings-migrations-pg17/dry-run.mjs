import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { candidateSha } from "./candidate.mjs";
import { rehearseRollback, rollbackRevision } from "./rollback.mjs";

const url = "postgresql://ci:ci@127.0.0.1:5432/settings_migrations_qa";
const release = candidateSha("migrations");
strictEqual(process.env.ZOOKA_SETTINGS_MIGRATIONS_DISPOSABLE, "1");
ok(process.env.ZOOKA_SETTINGS_MIGRATIONS_DATABASE_URL === url);
for (const name of [
  "PGHOST",
  "PGHOSTADDR",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "PGOPTIONS",
  "PGSERVICE",
  "PGSERVICEFILE",
  "PGSSLMODE",
  "PGSSLROOTCERT",
  "PGSSLCERT",
  "PGSSLKEY",
]) {
  ok(!process.env[name], "Ambient PostgreSQL setting refused");
}
const root = resolve(process.cwd());
const files = [
  [
    "lib/db/migrations/pending/0082_personal_integration_connections.sql",
    "089d4b8a6ef5c33b82f27a33c42e42d89f2247a4",
  ],
  [
    "lib/db/migrations/pending/0092_account_profile.sql",
    "ccaad02798e7731ada816af71361b74b00e9bcbd",
  ],
  [
    "scripts/release/settings-migration.mjs",
    "311d57fb06d0807b9ced2e2903108b7d30a841ed",
  ],
  ["lib/db/settings-scope.mjs", "25a7b31fd019096eb8339bbe93679a6cec7ae064"],
  [
    "lib/db/migrations/pending/0062_policy_subject_membership.sql",
    "172b83e2f8853b58a1ea8fe1119f5d772c27c1b7",
  ],
];
const source = files.map(([p, expected]) => {
  const b = readFileSync(resolve(root, p));
  strictEqual(
    createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex"),
    expected
  );
  return b.toString("utf8");
});
const { applySettingsMigration } = await import(
  pathToFileURL(resolve(root, files[2][0])).href
);
const membership = source[4];
const sql = postgres(url, {
  host: "127.0.0.1",
  port: 5432,
  database: "settings_migrations_qa",
  username: "ci",
  password: "ci",
  ssl: false,
  prepare: false,
  max: 1,
  onnotice: () => undefined,
  connect_timeout: 5,
});
const stages = [];
const pass = (name) => {
  stages.push(name);
  console.log(`PASS ${name}`);
};
const actor = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const org = "11111111-1111-4111-8111-111111111111";
const otherOrg = "22222222-2222-4222-8222-222222222222";
const rollback = new Error("intentional_disposable_rollback");
const columnNames = {
  account_profile: ["user_id", "display_name", "photo"],
  personal_integration_connection: [
    "organization_id",
    "user_id",
    "provider_id",
    "connection_id",
    "source",
    "encrypted_tokens",
    "account_id",
    "account_email",
    "display_name",
    "avatar_url",
    "scopes",
    "expires_at",
    "status",
    "last_used_at",
    "last_error",
    "revoked_at",
    "created_at",
    "updated_at",
  ],
};
const indexNames = [
  "account_profile_pkey",
  "personal_integration_connection_actor_idx",
  "personal_integration_connection_pkey",
];
async function checkFresh(db) {
  const [info] =
    await db`select current_database() as db,current_user as role,current_setting('server_version_num')::int/10000 as major, (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','S','v','m','f')) as objects,(select count(*)::int from pg_roles where rolname in ('zooka_app','zooka_runtime','zooka_service','zooka_approval_reporter','zooka_platform','engineer_ro','anon','authenticated','service_role')) as roles,(select count(*)::int from pg_database where not datistemplate and datname not in ('postgres','settings_migrations_qa')) as other_databases`;
  deepStrictEqual(
    { ...info },
    {
      db: "settings_migrations_qa",
      role: "ci",
      major: 17,
      objects: 0,
      roles: 0,
      other_databases: 0,
    }
  );
}
async function setup(tx, withService) {
  await tx.unsafe(`CREATE ROLE zooka_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE zooka_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
 CREATE ROLE engineer_ro NOLOGIN; CREATE ROLE service_role NOLOGIN;
 CREATE TABLE public."User"(id uuid PRIMARY KEY,password text);
 CREATE TABLE public."Organization"(id uuid PRIMARY KEY);
 CREATE TABLE public."OrganizationMember"("organizationId" uuid NOT NULL REFERENCES public."Organization"(id),"userId" uuid NOT NULL REFERENCES public."User"(id),PRIMARY KEY("organizationId","userId"));
 ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;`);
  await tx`INSERT INTO public."User" (id,password) VALUES (${actor},'synthetic'),(${other},'synthetic')`;
  await tx`INSERT INTO public."Organization" VALUES (${org}),(${otherOrg})`;
  await tx`INSERT INTO public."OrganizationMember" VALUES (${org},${actor}),(${otherOrg},${other})`;
  await tx.unsafe(membership);
  if (withService) {
    await tx.unsafe(`CREATE ROLE zooka_service LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 GRANT USAGE ON SCHEMA public TO zooka_service;
 GRANT SELECT (id,password) ON public."User" TO zooka_service;
 CREATE POLICY synthetic_settings_bootstrap ON public."User" FOR SELECT TO zooka_service USING (true);`);
  }
}
async function checkStructure(tx) {
  const rows =
    await tx`select table_name,column_name from information_schema.columns where table_schema='public' and table_name in ('personal_integration_connection','account_profile') order by table_name,ordinal_position`;
  for (const [table, cols] of Object.entries(columnNames)) {
    deepStrictEqual(
      rows.filter((r) => r.table_name === table).map((r) => r.column_name),
      cols
    );
  }
  const indexes =
    await tx`select indexname from pg_indexes where schemaname='public' and tablename in ('personal_integration_connection','account_profile') order by indexname`;
  deepStrictEqual(
    indexes.map((r) => r.indexname),
    indexNames
  );
  const rls =
    await tx`select relname,relrowsecurity from pg_class where oid in ('public.personal_integration_connection'::regclass,'public.account_profile'::regclass) order by relname`;
  strictEqual(rls.length, 2);
  ok(rls.every((r) => r.relrowsecurity));
}
try {
  await checkFresh(sql);
  pass("fresh PG17 loopback and exact source hashes");
  for (const withService of [false, true]) {
    try {
      await sql.begin(async (tx) => {
        await setup(tx, withService);
        await tx.unsafe(source[0]);
        strictEqual(
          await applySettingsMigration(
            tx,
            "pending/0092_account_profile.sql",
            source[1]
          ),
          "applied"
        );
        await checkStructure(tx);
        pass(
          `exact 21 columns and 3 indexes, RLS enabled (service=${withService})`
        );
        const policies =
          await tx`select policyname from pg_policies where schemaname='public' and tablename='account_profile'`;
        deepStrictEqual(
          policies.map((x) => x.policyname),
          withService ? ["zooka_settings_actor"] : []
        );
        pass(
          `profile policy matches official wrapper contract (service=${withService})`
        );
        await tx`INSERT INTO personal_integration_connection (organization_id,user_id,provider_id,source,encrypted_tokens) VALUES (${org},${actor},'synthetic','oauth','fixture'),(${otherOrg},${other},'synthetic','oauth','fixture')`;
        await tx.unsafe(source[0]);
        strictEqual(
          await applySettingsMigration(
            tx,
            "pending/0092_account_profile.sql",
            source[1]
          ),
          "verified"
        );
        const [count] =
          await tx`select count(*)::int as n from personal_integration_connection`;
        strictEqual(count.n, 2);
        pass(
          `0082 replay preserves fixtures, official 0092 wrapper verifies (service=${withService})`
        );
        await tx`SET LOCAL ROLE zooka_runtime`;
        await tx`select set_config('app.organization_id',${org},true),set_config('app.user_id',${actor},true),set_config('request.jwt.claim.sub',${actor},true)`;
        const visible =
          await tx`select user_id from personal_integration_connection`;
        deepStrictEqual(
          visible.map((r) => r.user_id),
          [actor]
        );
        await tx`RESET ROLE`;
        if (withService) {
          await tx`INSERT INTO account_profile VALUES (${actor},'fixture',''),(${other},'fixture','')`;
          await tx`SET LOCAL ROLE zooka_service`;
          await tx`select set_config('zooka.settings_user',${actor},true)`;
          const profiles = await tx`select user_id from account_profile`;
          deepStrictEqual(
            profiles.map((r) => r.user_id),
            [actor]
          );
          await tx`RESET ROLE`;
        } else {
          const [grants] =
            await tx`select count(*)::int as n from information_schema.role_table_grants where table_schema='public' and table_name='account_profile' and grantee<>current_user`;
          strictEqual(grants.n, 0);
        }
        pass(
          `restricted actor reads and profile access contract (service=${withService})`
        );
        await tx`GRANT SELECT ON public.account_profile TO engineer_ro`;
        await rejects(
          () =>
            applySettingsMigration(
              tx,
              "pending/0092_account_profile.sql",
              source[1]
            ),
          /settings_migration_incompatible/
        );
        pass(`wrapper rejects unexpected grant (service=${withService})`);
        throw rollback;
      });
    } catch (e) {
      if (e !== rollback) {
        throw e;
      }
    }
    await checkFresh(sql);
    pass(
      `transactional rollback restored empty synthetic database (service=${withService})`
    );
  }
  await rehearseRollback(sql, release);
  await checkFresh(sql);
  pass(
    "0093 refused PUBLIC membership helper, then replayed with restricted grants"
  );
  pass(
    "prior Commander with authenticated 0062 membership denied mismatched workspace reads, decisions and audit writes"
  );
  pass(
    "prior Commander scoped decisions on 0093, duplicate and conflicting retries refused, single audit, cooldown retained and fixture rolled back"
  );
  console.log(
    JSON.stringify({
      passed: stages.length,
      failed: 0,
      source: release,
      rollbackRevision,
      engine: "PostgreSQL 17 disposable",
      decision: "NO-GO hosted",
    })
  );
} finally {
  await sql.end({ timeout: 3 });
}
