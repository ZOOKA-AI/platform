// Exact pg_get_expr output in PostgreSQL 16 and 17. The policy has implicit
// WITH CHECK = USING. A different expression must never hide an enrolled factor.
export const SETTINGS_PREDICATE =
  "((user_id)::text = current_setting('zooka.settings_user'::text, true))";

// Before granting any settings access, require the existing login policy.
// Both probes use c for the catalog entry of the public User table.
export const SETTINGS_BOOTSTRAP_ACCESS = `
        c.relkind = 'r' AND c.relrowsecurity
        AND c.relowner <> 'zooka_service'::regrole
        AND pg_catalog.has_schema_privilege('zooka_service', c.relnamespace, 'USAGE')
        AND pg_catalog.has_column_privilege('zooka_service', c.oid, 'id', 'SELECT')
        AND pg_catalog.has_column_privilege('zooka_service', c.oid, 'password', 'SELECT')
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m
          WHERE m.roleid = 'zooka_service'::regrole AND m.member <> c.relowner)
        AND EXISTS (SELECT FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid
          AND p.polcmd = 'r' AND p.polpermissive AND p.polroles = ARRAY['zooka_service'::regrole::oid]
          AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = 'true')
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid
          AND p.polcmd IN ('r', '*') AND NOT p.polpermissive
          AND (0 = ANY(p.polroles) OR 'zooka_service'::regrole = ANY(p.polroles)))`;
