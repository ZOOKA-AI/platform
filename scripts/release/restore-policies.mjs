// Fixed placeholders for the disposable restore target only. Policy targets
// must exist even with pg_restore --no-privileges. Never import login roles,
// grants, memberships or arbitrary identifiers from the source cluster.
const drillRoles = [
  "zooka_primary",
  "zooka_platform",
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

// Compare policy bindings and expressions, not cluster-local OIDs. Also check
// the RLS flags on tables with no policies. Keep the metadata off stdout.
export const policyBindings = `
  SELECT c.relname AS relation, c.relrowsecurity AS enabled,
    c.relforcerowsecurity AS forced, p.policyname, p.cmd, p.permissive,
    p.qual AS using_expression, p.with_check AS check_expression,
    ARRAY(SELECT r::text FROM unnest(p.roles) AS r ORDER BY r::text COLLATE "C") AS targets
  FROM pg_catalog.pg_class c
  LEFT JOIN pg_catalog.pg_policies p
    ON p.schemaname = 'public' AND p.tablename = c.relname
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  ORDER BY c.relname::text COLLATE "C", p.policyname::text COLLATE "C"`;

// The disposable target deliberately omits source ACLs. Check the target
// independently for stray non-owner grants, including PUBLIC and columns.
// Never export permissions, identifiers or role memberships from the source.
export const drillGrantsClear = `
  WITH relations AS (
    SELECT oid, relowner, relacl FROM pg_catalog.pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
  )
  SELECT NOT EXISTS (
    SELECT FROM relations c, LATERAL pg_catalog.aclexplode(c.relacl) g
    WHERE g.grantee <> c.relowner
  ) AND NOT EXISTS (
    SELECT FROM relations c
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid,
    LATERAL pg_catalog.aclexplode(a.attacl) g
    WHERE a.attnum > 0 AND NOT a.attisdropped AND g.grantee <> c.relowner
  ) AS clear`;

// PG 17 deparses this scheduler CHECK with a single array cast. Parsing the
// dumped SQL can move the same varchar-to-text cast onto each literal.
// Accept only that exact one-way rewrite. Keep all other metadata verbatim.
const schedulerSource =
  "((status)::text = ANY ((ARRAY['finished'::character varying, 'idle'::character varying, 'failed'::character varying])::text[]))";
const schedulerRestored =
  "((status)::text = ANY (ARRAY[('finished'::character varying)::text, ('idle'::character varying)::text, ('failed'::character varying)::text]))";

export function policyBindingsMatch(source, restored) {
  const comparable = restored.map((row, index) => {
    if (
      row.relation === "SchedulerRun" &&
      row.policyname === "scheduler_run_update" &&
      row.cmd === "UPDATE" &&
      row.targets.length === 1 &&
      row.targets[0] === "zooka_platform" &&
      row.check_expression === schedulerRestored &&
      source[index]?.check_expression === schedulerSource
    ) {
      return { ...row, check_expression: schedulerSource };
    }
    return row;
  });
  return JSON.stringify(source) === JSON.stringify(comparable);
}
