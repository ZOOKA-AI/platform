DO $preview_postflight$
DECLARE r text; t text;
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND policyname='preview_personal_role_boundary'
      AND permissive='RESTRICTIVE' AND cmd='ALL' AND roles=ARRAY['public']::name[])<>9 THEN
    RAISE EXCEPTION 'Preview role boundary incomplete';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND policyname='preview_primary_tenant_context'
      AND tablename IN ('AgentTask','AgentSchedule') AND permissive='RESTRICTIVE' AND cmd='ALL'
      AND roles=ARRAY['zooka_primary']::name[])<>2 THEN
    RAISE EXCEPTION 'Primary tenant-context gate incomplete';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relname IN ('AgentTask','AgentSchedule','AgentExecution','AgentApproval','AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence')
      AND (NOT relrowsecurity OR NOT relforcerowsecurity)) THEN
    RAISE EXCEPTION 'Personal table RLS/FORCE state incorrect';
  END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    FOREACH t IN ARRAY ARRAY['personal_integration_connection','AgentTask','AgentSchedule','AgentExecution','AgentApproval','AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence'] LOOP
      IF has_table_privilege(r,format('public.%I',t),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(r,format('public.%I',t),'SELECT,INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'Unexpected API access: % -> %',r,t;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_service','zooka_platform'] LOOP
    IF has_any_column_privilege(r,'public.personal_integration_connection','SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(r,'public.personal_integration_connection','DELETE,TRUNCATE,TRIGGER') THEN
      RAISE EXCEPTION 'New personal credential table unexpectedly reachable by %',r;
    END IF;
  END LOOP;
  IF has_any_column_privilege('zooka_platform','public."OrganizationMember"','SELECT,INSERT,UPDATE,REFERENCES')
      OR has_column_privilege('zooka_platform','public."AgentExecution"','resultSummary','SELECT')
      OR has_column_privilege('zooka_platform','public."AgentSchedule"','instruction','SELECT')
      OR has_table_privilege('zooka_platform','public."AgentTask"','INSERT,UPDATE,DELETE')
      OR has_table_privilege('zooka_platform','public."AgentSchedule"','INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Platform scope was broadened beyond queue metadata';
  END IF;
  IF has_table_privilege('zooka_runtime','public."AgentExecution"','DELETE') THEN
    RAISE EXCEPTION 'Direct execution deletion was reintroduced';
  END IF;
END $preview_postflight$;
