-- Dedicated scheduler credential, for candidate ebf7fab (lib/agents/scheduler.ts).
-- Safe for either the aligned EU Preview or SG production project, bound by the
-- management connector project_id. No data, credentials, defaults, or existing
-- role/policy definitions are changed. Password provisioning remains separate.
-- DATABASE_URL_PLATFORM must use a direct/session connection on port 5432.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, public;

DO $platform$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['AgentTask','AgentExecution','SchedulerRun'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass(format('public.%I',t)) AND relrowsecurity) THEN
      RAISE EXCEPTION 'Required scheduler table missing or RLS disabled: %',t;
    END IF;
  END LOOP;
  IF to_regrole('zooka_platform') IS NULL THEN
    CREATE ROLE zooka_platform LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zooka_platform' AND
    (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR NOT rolcanlogin)) THEN
    RAISE EXCEPTION 'Refusing unsafe pre-existing zooka_platform attributes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member=to_regrole('zooka_platform')) THEN
    RAISE EXCEPTION 'zooka_platform must not inherit any role';
  END IF;
  IF has_schema_privilege('zooka_platform','public','CREATE') OR EXISTS (
    SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=to_regrole('zooka_platform')
  ) THEN
    RAISE EXCEPTION 'zooka_platform must not own application objects or create objects in public';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO zooka_platform',current_database());
END $platform$;

GRANT USAGE ON SCHEMA public TO zooka_platform;
-- Queue/lease selection only. No agent, account, message, secret, budget, or
-- execution-result columns are granted to this connection.
GRANT SELECT (id,"taskId","organizationId",tool,status,"leaseExpiresAt")
  ON TABLE public."AgentExecution" TO zooka_platform;
GRANT SELECT (id,"organizationId","createdAt",payload,title,instruction,"ownerAgentId",status)
  ON TABLE public."AgentTask" TO zooka_platform;
GRANT SELECT (id), INSERT (status),
  UPDATE (status,"finishedAt","claimedCount","succeededCount","failedCount","skippedCount","reclaimedCount",detail,error)
  ON TABLE public."SchedulerRun" TO zooka_platform;

DO $platform$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentExecution' AND policyname='scheduler_queue_read') THEN
    CREATE POLICY scheduler_queue_read ON public."AgentExecution" FOR SELECT TO zooka_platform USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTask' AND policyname='scheduler_queue_read') THEN
    CREATE POLICY scheduler_queue_read ON public."AgentTask" FOR SELECT TO zooka_platform USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='scheduler_run_read') THEN
    CREATE POLICY scheduler_run_read ON public."SchedulerRun" FOR SELECT TO zooka_platform USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='scheduler_run_insert') THEN
    CREATE POLICY scheduler_run_insert ON public."SchedulerRun" FOR INSERT TO zooka_platform WITH CHECK (status='running');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='scheduler_run_update') THEN
    CREATE POLICY scheduler_run_update ON public."SchedulerRun" FOR UPDATE TO zooka_platform USING (true) WITH CHECK (status IN ('finished','idle','failed'));
  END IF;
END $platform$;

DO $platform$
DECLARE t text; p text;
BEGIN
  FOREACH t IN ARRAY ARRAY['User','Account','PasswordResetToken','Chat','Message_v2','WorkspaceSecret','InternalExecutionBudget','AgentIdentity'] LOOP
    IF to_regclass(format('public.%I',t)) IS NOT NULL AND has_any_column_privilege('zooka_platform',format('public.%I',t),'SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'Platform role has unexpected access to %',t;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['AgentTask','AgentExecution','SchedulerRun'] LOOP
    FOREACH p IN ARRAY ARRAY['DELETE','TRUNCATE','TRIGGER','REFERENCES'] LOOP
      IF has_table_privilege('zooka_platform',format('public.%I',t),p) THEN
        RAISE EXCEPTION 'Platform role has unexpected % privilege on %',p,t;
      END IF;
    END LOOP;
  END LOOP;
  IF has_column_privilege('zooka_platform','public."AgentExecution"','resultSummary','SELECT') OR
     has_column_privilege('zooka_platform','public."AgentExecution"','id','UPDATE') OR
     has_column_privilege('zooka_platform','public."AgentTask"','id','INSERT') THEN
    RAISE EXCEPTION 'Platform queue scope exceeds the scheduler queries';
  END IF;
END $platform$;
COMMIT;
