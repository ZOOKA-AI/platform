-- DESIGN ONLY: prove in disposable DB; not an approved production migration.
-- Must be executed inside one operator-owned transaction. No credentials.
DO $reporter$
DECLARE
  reporter_oid oid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'AgentApproval'
      AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'approval_reporter_requires_forced_rls';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_approval_reporter') THEN
    CREATE ROLE zooka_approval_reporter NOLOGIN NOINHERIT NOSUPERUSER
      NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  SELECT oid INTO reporter_oid
    FROM pg_roles
    WHERE rolname = 'zooka_approval_reporter'
      AND NOT rolcanlogin AND NOT rolinherit
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication;
  IF reporter_oid IS NULL THEN
    RAISE EXCEPTION 'approval_reporter_unverified_existing_role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member = reporter_oid OR roleid = reporter_oid
  ) THEN
    RAISE EXCEPTION 'approval_reporter_has_membership';
  END IF;
END
$reporter$;

GRANT USAGE ON SCHEMA public TO zooka_approval_reporter;
GRANT SELECT (id, "taskId", "organizationId", status, "createdAt")
  ON public."AgentApproval" TO zooka_approval_reporter;

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'AgentApproval'
      AND policyname = 'approval_reporter_select'
  ) THEN
    CREATE POLICY approval_reporter_select ON public."AgentApproval"
      AS PERMISSIVE FOR SELECT TO zooka_approval_reporter USING (true);
  END IF;

  -- A mismatched existing policy or restrictive policy is an explicit blocker.
  -- Never overwrite uncertainty or widen any other role.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'AgentApproval'
      AND policyname = 'approval_reporter_select' AND cmd = 'SELECT'
      AND permissive = 'PERMISSIVE'
      AND roles = ARRAY['zooka_approval_reporter']::name[] AND qual = 'true'
  ) OR EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'AgentApproval'
      AND permissive = 'RESTRICTIVE'
  ) THEN
    RAISE EXCEPTION 'approval_reporter_unverified_policy';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = 'public."AgentApproval"'::regclass
      AND a.attnum > 0 AND NOT a.attisdropped
      AND has_column_privilege('zooka_approval_reporter', a.attrelid, a.attnum, 'SELECT')
      AND a.attname NOT IN ('id','taskId','organizationId','status','createdAt')
  ) OR has_table_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'SELECT')
    OR has_any_column_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'INSERT')
    OR has_any_column_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'UPDATE')
    OR has_table_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'DELETE')
    OR has_table_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'TRUNCATE')
    OR has_any_column_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'REFERENCES')
    OR has_table_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'TRIGGER')
  THEN
    RAISE EXCEPTION 'approval_reporter_excess_approval_privilege';
  END IF;

  -- PUBLIC grants also apply to this role and cannot safely be overridden by
  -- revoking one role's ACL. Fail instead of touching anyone else's grants.
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname NOT IN ('pg_catalog','pg_toast','information_schema')
      AND n.nspname !~ '^pg_(temp|toast_temp)_'
      AND c.relkind IN ('r','p','v','m','f')
      AND c.oid <> 'public."AgentApproval"'::regclass
      AND has_schema_privilege('zooka_approval_reporter', n.oid, 'USAGE')
      AND (
        has_any_column_privilege('zooka_approval_reporter', c.oid, 'SELECT')
        OR has_any_column_privilege('zooka_approval_reporter', c.oid, 'INSERT')
        OR has_any_column_privilege('zooka_approval_reporter', c.oid, 'UPDATE')
        OR has_any_column_privilege('zooka_approval_reporter', c.oid, 'REFERENCES')
        OR has_table_privilege('zooka_approval_reporter', c.oid, 'DELETE')
        OR has_table_privilege('zooka_approval_reporter', c.oid, 'TRUNCATE')
        OR has_table_privilege('zooka_approval_reporter', c.oid, 'TRIGGER')
      )
  ) THEN
    RAISE EXCEPTION 'approval_reporter_excess_relation_privilege';
  END IF;

  -- A callable non-catalog definer function can bypass the column/RLS boundary;
  -- volatile routines and procedures require independent side-effect review.
  -- No blind revocation: blockers must be handled by a separately reviewed ACL.
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','pg_toast','information_schema')
      AND n.nspname !~ '^pg_(temp|toast_temp)_'
      AND has_schema_privilege('zooka_approval_reporter', n.oid, 'USAGE')
      AND has_function_privilege('zooka_approval_reporter', p.oid, 'EXECUTE')
      AND (p.prosecdef OR p.provolatile = 'v' OR p.prokind = 'p')
  ) THEN
    RAISE EXCEPTION 'approval_reporter_unreviewed_callable_routine';
  END IF;
END
$policy$;
