-- Apply separately from the application release, in one operator-owned transaction.
-- The reporting login is provisioned separately, after the ACL is verified.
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
      AND NOT rolinherit
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication;
  IF reporter_oid IS NULL THEN
    RAISE EXCEPTION 'approval_reporter_unverified_existing_role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = reporter_oid
      OR (m.roleid = reporter_oid AND (m.set_option OR m.inherit_option OR NOT m.admin_option))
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
    OR (CASE WHEN current_setting('server_version_num')::int >= 170000
      THEN has_table_privilege('zooka_approval_reporter', 'public."AgentApproval"', 'MAINTAIN') ELSE false END)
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
        OR CASE WHEN current_setting('server_version_num')::int >= 170000
          THEN has_table_privilege('zooka_approval_reporter', c.oid, 'MAINTAIN') ELSE false END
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
      AND (p.prosecdef OR p.prokind = 'p' OR
        (p.provolatile = 'v' AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)))
  ) THEN
    RAISE EXCEPTION 'approval_reporter_unreviewed_callable_routine';
  END IF;
END
$policy$;

-- One global cooldown, containing no approval, user or tenant identifiers.
CREATE TABLE IF NOT EXISTS public.approval_alert_delivery (
  alert_key text PRIMARY KEY CHECK (alert_key = 'agent_approvals_pending_24h'),
  next_attempt_at timestamptz NOT NULL
);
ALTER TABLE public.approval_alert_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_alert_delivery FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.approval_alert_delivery FROM PUBLIC;

DO $delivery$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
    WHERE c.oid = 'public.approval_alert_delivery'::regclass
      AND c.relkind = 'r' AND c.relpersistence = 'p'
      AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indnkeyatts = 1
      AND a.attname = 'alert_key' AND a.atttypid = 'text'::regtype
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.approval_alert_delivery'::regclass
      AND a.attname = 'next_attempt_at' AND a.atttypid = 'timestamptz'::regtype
      AND a.attnotnull AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'approval_alert_delivery_unverified_schema';
  END IF;
  IF to_regrole('anon') IS NOT NULL THEN
    REVOKE ALL ON public.approval_alert_delivery FROM anon;
  END IF;
  IF to_regrole('authenticated') IS NOT NULL THEN
    REVOKE ALL ON public.approval_alert_delivery FROM authenticated;
  END IF;
  IF to_regrole('service_role') IS NOT NULL THEN
    REVOKE ALL ON public.approval_alert_delivery FROM service_role;
  END IF;
  -- An install without the restricted scheduler role may run without monitoring.
  -- Reapply this ACL before enabling the monitor if that role is added later.
  IF to_regrole('zooka_platform') IS NOT NULL THEN
    GRANT SELECT (alert_key, next_attempt_at), INSERT (alert_key, next_attempt_at),
      UPDATE (next_attempt_at) ON public.approval_alert_delivery TO zooka_platform;
    DROP POLICY IF EXISTS approval_alert_delivery_platform ON public.approval_alert_delivery;
    CREATE POLICY approval_alert_delivery_platform ON public.approval_alert_delivery
      TO zooka_platform USING (alert_key = 'agent_approvals_pending_24h')
      WITH CHECK (alert_key = 'agent_approvals_pending_24h');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'approval_alert_delivery' AND policyname <> 'approval_alert_delivery_platform')
    OR EXISTS (
      SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
      WHERE c.oid = 'public.approval_alert_delivery'::regclass AND acl.grantee <> c.relowner
    ) OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      CROSS JOIN LATERAL aclexplode(a.attacl) acl
      WHERE c.oid = 'public.approval_alert_delivery'::regclass AND acl.grantee <> c.relowner
        AND (acl.grantee IS DISTINCT FROM to_regrole('zooka_platform')::oid OR acl.is_grantable OR
          NOT ((acl.privilege_type IN ('SELECT', 'INSERT') AND a.attname IN ('alert_key', 'next_attempt_at'))
            OR (acl.privilege_type = 'UPDATE' AND a.attname = 'next_attempt_at')))
    ) THEN
    RAISE EXCEPTION 'approval_alert_delivery_unverified_acl';
  END IF;
END
$delivery$;
