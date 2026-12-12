// Read-only security audit of the database named in DATABASE_URL.
//
// Runs only catalog queries inside a READ ONLY transaction: no DDL, no GRANT, no row data. Each
// check prints one line, `AUDIT <check> <json>`, with names and counts only. A check that fails
// prints `AUDIT_ERROR <check> <message>` and the script exits 1 at the end, so a failed query is
// reported as a failure, never as an empty (clean-looking) result.
//
// Used by the `audit` mode of .github/workflows/db-migrate-production.yml, which the ZOOKA agent's
// db_audit_readonly tool dispatches. The connection string is never printed.
import postgres from "postgres";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";

/** Roles that only the database provider itself uses; listed separately, never as findings. */
const PROVIDER_ROLES = [
  "postgres", "supabase_admin", "supabase_auth_admin", "supabase_storage_admin",
  "supabase_replication_admin", "supabase_read_only_user", "supabase_realtime_admin",
  "supabase_functions_admin", "pgbouncer", "authenticator", "service_role", "dashboard_user",
  "pgsodium_keyholder", "pgsodium_keyiduser", "pgsodium_keymaker", "supabase_etl_admin",
];

export const CHECKS = {
  // Public tables without row level security.
  rls_disabled_tables: `
    select c.relname as name from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity
    order by 1`,
  // RLS on but no policy: every non-owner read is denied (often intended for service tables).
  rls_without_policy: `
    select c.relname as name from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and c.relrowsecurity
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
    order by 1`,
  // Anything the Supabase REST roles can touch directly.
  anon_grant_tables: `
    select table_name as name, string_agg(distinct grantee || ':' || privilege_type, ',' order by grantee || ':' || privilege_type) as privileges
    from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon','authenticated')
    group by table_name order by 1`,
  anon_grant_sequences: `
    select c.relname as name from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
      and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE'))
    order by 1`,
  // SECURITY DEFINER functions that the REST roles may execute.
  definer_functions_anon_exec: `
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    order by 1`,
  // Default privileges that would hand future objects to the REST roles.
  default_acl_rest_roles: `
    select pg_get_userbyid(d.defaclrole) || ':' || d.defaclobjtype::text as name
    from pg_default_acl d
    where d.defaclnamespace in (0, 'public'::regnamespace)
      and exists (select 1 from aclexplode(d.defaclacl) a
                  where a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated')))
    order by 1`,
  // Roles that bypass RLS or are superusers, other than the provider's own.
  bypassrls_roles: `
    select rolname as name, rolsuper as superuser, rolbypassrls as bypassrls from pg_roles
    where (rolbypassrls or rolsuper) and rolname <> all ($1::text[])
    order by 1`,
  // The application roles' attributes (must not bypass RLS).
  app_roles: `
    select rolname as name, rolsuper as superuser, rolbypassrls as bypassrls, rolcanlogin as login
    from pg_roles where rolname in ('zooka_app','zooka_runtime','engineer_ro') order by 1`,
  invalid_indexes: `
    select c.relname as name from pg_index i join pg_class c on c.oid = i.indexrelid
    where c.relnamespace = 'public'::regnamespace and not i.indisvalid order by 1`,
  unvalidated_foreign_keys: `
    select conrelid::regclass::text || '.' || conname as name from pg_constraint
    where contype = 'f' and not convalidated and connamespace = 'public'::regnamespace order by 1`,
};

export async function runAudit(sql, print = console.log) {
  let failed = 0;
  await sql.begin("read only", async (tx) => {
    for (const [check, query] of Object.entries(CHECKS)) {
      try {
        // Each check in its own savepoint: a failing check is reported and the others still run.
        const rows = await tx.savepoint((sp) =>
          query.includes("$1") ? sp.unsafe(query, [PROVIDER_ROLES]) : sp.unsafe(query)
        );
        print(`AUDIT ${check} ${JSON.stringify({ count: rows.length, items: rows.map((row) => ({ ...row })) })}`);
      } catch (error) {
        failed++;
        // The message is the database's own (no data, no connection string); it stays on one line.
        const message = String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 300);
        print(`AUDIT_ERROR ${check} ${message}`);
      }
    }
  });
  return failed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {}, ...postgresTlsOptions(url) });
  try {
    const failed = await runAudit(sql);
    console.log(`AUDIT_DONE checks=${Object.keys(CHECKS).length} errors=${failed}`);
    process.exitCode = failed > 0 ? 1 : 0;
  } catch (error) {
    console.error(`AUDIT_FATAL ${String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 300)}`);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
