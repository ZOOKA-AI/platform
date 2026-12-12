-- Preserve the existing service reporting and platform queue capabilities.
-- These are DB roles, never a JWT role field or a request-provided setting.
-- Service SELECT was already table-wide; this is not a metadata-only service role.
-- Keep membership subqueries out of the platform query plan: it must not receive
-- OrganizationMember access merely to bootstrap the persisted task actor.
ALTER POLICY "AgentTask_personal_actor" ON public."AgentTask" TO zooka_app,zooka_runtime,zooka_primary;
ALTER POLICY "AgentSchedule_personal_actor" ON public."AgentSchedule" TO zooka_runtime,zooka_primary;
ALTER POLICY personal_task_visibility ON public."AgentExecution" TO zooka_runtime,zooka_primary;
ALTER POLICY personal_task_visibility ON public."AgentApproval" TO zooka_app,zooka_runtime,zooka_primary;
ALTER POLICY personal_task_visibility ON public."AgentDecision" TO zooka_app,zooka_runtime,zooka_primary;
ALTER POLICY "BrowserSession_personal_owner" ON public."BrowserSession" TO zooka_runtime,zooka_primary;
ALTER POLICY "BrowserEvent_personal_owner" ON public."BrowserEvent" TO zooka_runtime,zooka_primary;
ALTER POLICY "BrowserEvidence_personal_owner" ON public."BrowserEvidence" TO zooka_runtime,zooka_primary;

-- The historical primary materializer has permissive true policies on these
-- two tables. PR539 now materializes in the persisted actor's runtime scope.
-- Keep those policy definitions, but require primary callers to supply the
-- active organization; membership and personal-actor checks still intersect it.
-- Service reporting and the platform selector do not receive this restriction.
DO $preview_primary_context$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['AgentTask','AgentSchedule'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS preview_primary_tenant_context ON public.%I',table_name);
    EXECUTE format('CREATE POLICY preview_primary_tenant_context ON public.%I AS RESTRICTIVE FOR ALL TO zooka_primary
      USING ("organizationId" = nullif(current_setting(''app.organization_id'',true),'''')
        AND public.app_is_org_member(current_setting(''app.organization_id'',true)))
      WITH CHECK ("organizationId" = nullif(current_setting(''app.organization_id'',true),'''')
        AND public.app_is_org_member(current_setting(''app.organization_id'',true)))',table_name);
  END LOOP;
END $preview_primary_context$;

-- The PUBLIC restrictive boundary prevents an unexpected reader from escaping
-- personal policy checks merely because that role is not in the actor TO list.
DO $preview_boundary$
DECLARE r record; predicate text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('personal_integration_connection',ARRAY['zooka_app','zooka_runtime']),
    ('AgentTask',ARRAY['zooka_app','zooka_runtime','zooka_primary','zooka_service','zooka_platform']),
    ('AgentSchedule',ARRAY['zooka_runtime','zooka_primary','zooka_service','zooka_platform']),
    ('AgentExecution',ARRAY['zooka_runtime','zooka_primary','zooka_service','zooka_platform']),
    ('AgentApproval',ARRAY['zooka_app','zooka_runtime','zooka_primary','zooka_service']),
    ('AgentDecision',ARRAY['zooka_app','zooka_runtime','zooka_primary','zooka_service']),
    ('BrowserSession',ARRAY['zooka_runtime','zooka_primary','zooka_service']),
    ('BrowserEvent',ARRAY['zooka_runtime','zooka_primary','zooka_service']),
    ('BrowserEvidence',ARRAY['zooka_runtime','zooka_primary','zooka_service'])
  ) AS boundary(table_name,allowed_roles) LOOP
    predicate := format('current_user::text = ANY (%L::text[])',r.allowed_roles);
    -- Only this new compatibility policy is replaced on a second application.
    EXECUTE format('DROP POLICY IF EXISTS preview_personal_role_boundary ON public.%I',r.table_name);
    EXECUTE format('CREATE POLICY preview_personal_role_boundary ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (%s) WITH CHECK (%s)',r.table_name,predicate,predicate);
  END LOOP;
END $preview_boundary$;

-- The exact extra columns referenced by scheduler.ts:227,241,300.
GRANT SELECT ("actorUserId") ON public."AgentTask" TO zooka_platform;
GRANT SELECT (id,"organizationId","actorUserId",enabled,"nextRunAt",tool)
  ON public."AgentSchedule" TO zooka_platform;
DO $preview_schedule$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentSchedule'
      AND policyname='scheduler_queue_read' AND
      (permissive<>'PERMISSIVE' OR cmd<>'SELECT' OR roles<>ARRAY['zooka_platform']::name[] OR qual<>'true')) THEN
    RAISE EXCEPTION 'Unexpected pre-existing schedule queue policy';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentSchedule' AND policyname='scheduler_queue_read') THEN
    CREATE POLICY scheduler_queue_read ON public."AgentSchedule" FOR SELECT TO zooka_platform USING (true);
  END IF;
END $preview_schedule$;

-- This layer grants no credential-table access to primary, service or platform,
-- and changes no service mutation, role attribute, membership, or default ACL.
-- Existing postgres/service_role BYPASSRLS behavior remains an explicit limit.
