-- Requires the observed EU application role model. No role creation or repair.
DO $preview_preflight$
DECLARE
  role_name text;
  target_role text;
  table_name text;
  expected_table jsonb := -- EXPECTED_TABLE_GRANTS
  ;
  expected_column jsonb := -- EXPECTED_COLUMN_GRANTS
  ;
  expected_policy jsonb := -- EXPECTED_POLICIES
  ;
  has_personal boolean := to_regclass('public.personal_integration_connection') IS NOT NULL;
  new_column_count integer;
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'Reviewed for PostgreSQL 17 only';
  END IF;
  IF to_regclass('public.zooka_users') IS NULL OR to_regclass('public.zooka_wallets') IS NULL THEN
    RAISE EXCEPTION 'Expected isolated EU legacy markers are absent';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['zooka_runtime','zooka_primary','zooka_service','zooka_platform'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name AND rolcanlogin
        AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolinherit) THEN
      RAISE EXCEPTION 'Unexpected dedicated role attributes: %', role_name;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member=to_regrole(role_name))
        OR has_schema_privilege(role_name,'public','CREATE')
        OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=to_regrole(role_name)) THEN
      RAISE EXCEPTION 'Unexpected role membership, ownership, or public CREATE: %', role_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zooka_app' AND NOT rolcanlogin
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole)
      OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=to_regrole('zooka_app')) THEN
    RAISE EXCEPTION 'Unexpected legacy zooka_app role or membership';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['zooka_app','zooka_runtime','zooka_primary','anon','authenticated'] LOOP
    FOREACH target_role IN ARRAY ARRAY['zooka_service','zooka_platform'] LOOP
      IF pg_has_role(role_name,target_role,'SET') OR pg_has_role(role_name,target_role,'MEMBER') THEN
        RAISE EXCEPTION 'Caller may assume privileged server role: % -> %',role_name,target_role;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH table_name IN ARRAY ARRAY['Organization','User','OrganizationMember','AgentTask','AgentSchedule',
      'AgentExecution','AgentApproval','AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence','WorkspaceSecret','SchedulerRun'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass(format('public.%I',table_name))
        AND relkind='r' AND relowner=to_regrole('postgres') AND relrowsecurity) THEN
      RAISE EXCEPTION 'Expected postgres-owned RLS table absent: %', table_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."OrganizationMember"'::regclass
      AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY ("organizationId", "userId")') THEN
    RAISE EXCEPTION 'Personal membership foreign key target differs';
  END IF;
  IF to_regprocedure('public.app_is_org_member(text)') IS NULL
      OR NOT has_function_privilege('zooka_runtime','public.app_is_org_member(text)','EXECUTE') THEN
    RAISE EXCEPTION 'Existing authenticated membership helper unavailable';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(expected_policy)
      AS e("table" text,name text,permissive text,roles name[],cmd text,qual_md5 text,check_md5 text)
    LEFT JOIN pg_policies p ON p.schemaname='public' AND p.tablename=e."table" AND p.policyname=e.name
    WHERE p.policyname IS NULL OR p.permissive<>e.permissive OR NOT (p.roles @> e.roles AND p.roles <@ e.roles) OR p.cmd<>e.cmd
      OR md5(coalesce(p.qual,''))<>e.qual_md5 OR md5(coalesce(p.with_check,''))<>e.check_md5
  ) THEN RAISE EXCEPTION 'Observed EU original policies drifted; review before application'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename IN
      ('personal_integration_connection','AgentTask','AgentSchedule','AgentExecution','AgentApproval','AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence')
      AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(expected_policy) AS e("table" text,name text)
        WHERE e."table"=p.tablename AND e.name=p.policyname)
      AND NOT (has_personal AND (
        p.policyname='preview_personal_role_boundary'
        OR (p.tablename='personal_integration_connection' AND p.policyname='personal_integration_connection_owner')
        OR (p.tablename='AgentTask' AND p.policyname='AgentTask_personal_actor')
        OR (p.tablename='AgentSchedule' AND p.policyname IN ('AgentSchedule_personal_actor','scheduler_queue_read'))
        OR (p.tablename IN ('AgentTask','AgentSchedule') AND p.policyname='preview_primary_tenant_context')
        OR (p.tablename IN ('AgentExecution','AgentApproval','AgentDecision') AND p.policyname='personal_task_visibility')
        OR (p.tablename IN ('BrowserSession','BrowserEvent','BrowserEvidence') AND p.policyname=p.tablename||'_personal_owner')
      ))
  ) THEN RAISE EXCEPTION 'Unexpected personal-table policy requires review'; END IF;

  -- No undisclosed table-wide read/write grant is accepted, even on a new role.
  IF EXISTS (
    WITH expected AS (SELECT * FROM jsonb_to_recordset(expected_table)
      AS e("table" text,role text,privilege text,grantable boolean)),
    actual AS (SELECT c.relname AS "table", CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS role,
      a.privilege_type AS privilege,a.is_grantable AS grantable
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.relnamespace='public'::regnamespace AND c.relname IN (SELECT DISTINCT e."table" FROM expected e))
    (SELECT * FROM expected EXCEPT SELECT * FROM actual)
    UNION ALL
    (SELECT * FROM actual EXCEPT SELECT * FROM expected)
  ) THEN RAISE EXCEPTION 'Observed EU table ACLs drifted; review before application'; END IF;

  -- Reapplication permits only the exact additions made by this layer.
  IF EXISTS (
    WITH expected AS (SELECT * FROM jsonb_to_recordset(expected_column)
      AS e("table" text,"column" text,role text,privilege text,grantable boolean)),
    additions AS (
      SELECT 'AgentTask'::text AS "table",'actorUserId'::text AS "column",'zooka_platform'::text AS role,'SELECT'::text AS privilege,false AS grantable
      UNION ALL SELECT 'AgentSchedule',x,'zooka_platform','SELECT',false
        FROM unnest(ARRAY['id','organizationId','actorUserId','enabled','nextRunAt','tool']) x
    ),
    actual AS (SELECT c.relname AS "table",a.attname::text AS "column",
      CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS role,
      x.privilege_type AS privilege,x.is_grantable AS grantable
      FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid CROSS JOIN LATERAL aclexplode(a.attacl) x
      WHERE c.relnamespace='public'::regnamespace AND c.relname IN
        ('AgentTask','AgentSchedule','AgentExecution','AgentApproval','AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence')
        AND NOT a.attisdropped)
    (SELECT * FROM expected EXCEPT SELECT * FROM actual)
    UNION ALL
    (SELECT * FROM actual EXCEPT (SELECT * FROM expected UNION ALL SELECT * FROM additions WHERE has_personal))
  ) THEN RAISE EXCEPTION 'Observed EU column ACLs drifted; review before application'; END IF;

  SELECT count(*) INTO new_column_count FROM pg_attribute
  WHERE NOT attisdropped AND (
    (attrelid='public."AgentTask"'::regclass AND attname IN ('actorUserId','agentUsageReservationId','agentUsageReleaseRequested'))
    OR (attrelid='public."AgentSchedule"'::regclass AND attname='actorUserId')
    OR (attrelid='public."WorkspaceSecret"'::regclass AND attname='lastModifiedBy'));
  IF (NOT has_personal AND new_column_count<>0) OR (has_personal AND new_column_count<>5) THEN
    RAISE EXCEPTION 'Partial personal schema requires separate review';
  END IF;
  IF has_personal AND (SELECT count(*) FROM pg_policies WHERE schemaname='public'
      AND policyname='preview_personal_role_boundary' AND permissive='RESTRICTIVE' AND cmd='ALL'
      AND roles=ARRAY['public']::name[] AND tablename IN
      ('personal_integration_connection','AgentTask','AgentSchedule','AgentExecution','AgentApproval','AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence'))<>9 THEN
    RAISE EXCEPTION 'Existing personal schema lacks this reviewed Preview boundary';
  END IF;
END $preview_preflight$;
