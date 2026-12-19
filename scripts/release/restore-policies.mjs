// Fixed placeholders for the disposable restore target only. Policy targets
// must exist even with pg_restore --no-privileges. Never import login roles,
// grants, memberships or arbitrary identifiers from the source cluster.
const drillRoles = [
  "zooka_runtime",
  "zooka_app",
  "zooka_finance",
  "zooka_service",
  "engineer_ro",
  "anon",
  "authenticated",
  "service_role",
];

export function prepareDrillRoles() {
  return drillRoles
    .map(
      (role) => `
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
            CREATE ROLE ${role} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
          END IF;
        END $$;`
    )
    .join("\n");
}

// Compare policy bindings by name, not by cluster-local OID. Also check the
// RLS flags on tables with no policies. Keep the actual metadata off stdout.
export const policyBindings = `
  SELECT c.relname AS relation, c.relrowsecurity AS enabled,
    c.relforcerowsecurity AS forced, p.policyname, p.cmd, p.permissive,
    ARRAY(SELECT r::text FROM unnest(p.roles) AS r ORDER BY r::text COLLATE "C") AS targets
  FROM pg_catalog.pg_class c
  LEFT JOIN pg_catalog.pg_policies p
    ON p.schemaname = 'public' AND p.tablename = c.relname
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  ORDER BY c.relname::text COLLATE "C", p.policyname::text COLLATE "C"`;
