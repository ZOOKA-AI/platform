// Dedicated QA contract. This module has no network or DDL entry point.
// A policy digest must come from the independent review of the target catalog.
// Never populate the expected value from the connection being accepted.
// Use the catalog trees and OIDs for this target, not a role-dependent
// deparse of policy expressions. A restore to a new cluster requires re-review.
export const APPROVAL_POLICY_DIGEST = `(
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(
      c.relowner, c.relrowsecurity, c.relforcerowsecurity, c.relacl::text,
      (SELECT jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.attacl::text) ORDER BY a.attnum)
        FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
      (SELECT jsonb_agg(jsonb_build_array(p.polname,p.polpermissive,p.polcmd,p.polroles,
          p.polqual::text,p.polwithcheck::text) ORDER BY p.polname COLLATE "C")
        FROM pg_catalog.pg_policy p WHERE p.polrelid=c.oid),
      (SELECT jsonb_agg(jsonb_build_array(m.roleid,m.member,m.grantor,m.admin_option,m.inherit_option,m.set_option)
          ORDER BY m.roleid,m.member,m.grantor)
        FROM pg_catalog.pg_auth_members m WHERE m.member='zooka_service'::regrole
          OR m.roleid='zooka_service'::regrole)
    )::text, 'UTF8')), 'hex')
  FROM pg_catalog.pg_class c WHERE c.oid='public."AgentApproval"'::regclass
)`;

export const APPROVAL_SOURCE_OK = `(
  current_setting('server_version_num')::int BETWEEN 170000 AND 179999
  AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
    JOIN pg_catalog.pg_class c ON c.oid='public."AgentApproval"'::regclass
    WHERE r.rolname='zooka_service' AND NOT r.rolsuper AND NOT r.rolbypassrls
      AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
      AND c.relkind='r' AND c.relowner<>r.oid AND c.relrowsecurity AND c.relforcerowsecurity
      AND has_schema_privilege(r.oid,'public','USAGE')
      AND NOT has_schema_privilege(r.oid,'public','CREATE')
      AND (SELECT count(*)=5 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid
        AND a.attnum>0 AND NOT a.attisdropped
        AND a.attname IN ('id','taskId','organizationId','status','createdAt')
        AND has_column_privilege(r.oid,c.oid,a.attnum,'SELECT'))
  ) AND (
    SELECT count(*) FILTER (WHERE permissive='RESTRICTIVE')=2
      AND bool_or(permissive='RESTRICTIVE' AND policyname='personal_task_visibility'
        AND cmd='ALL' AND cardinality(roles)=3
        AND roles @> ARRAY['zooka_app','zooka_primary','zooka_runtime']::name[]
        AND qual IS NOT NULL AND with_check IS NOT NULL)
      AND bool_or(permissive='RESTRICTIVE' AND policyname='preview_personal_role_boundary'
        AND cmd='ALL' AND roles=ARRAY['public']::name[]
        AND qual=with_check AND qual IN (
          $boundary$(CURRENT_USER = ANY (ARRAY['zooka_app'::name, 'zooka_runtime'::name, 'zooka_primary'::name, 'zooka_service'::name]))$boundary$,
          $boundary$((CURRENT_USER)::text = ANY (ARRAY['zooka_app'::text, 'zooka_runtime'::text, 'zooka_primary'::text, 'zooka_service'::text]))$boundary$,
          $boundary$(CURRENT_USER = ANY (ARRAY['zooka_app'::text, 'zooka_runtime'::text, 'zooka_primary'::text, 'zooka_service'::text]))$boundary$,
          $boundary$((CURRENT_USER)::text = ANY ('{zooka_app,zooka_runtime,zooka_primary,zooka_service}'::text[]))$boundary$,
          $boundary$(CURRENT_USER = ANY ('{zooka_app,zooka_runtime,zooka_primary,zooka_service}'::text[]))$boundary$
        ))
      AND bool_or(permissive='PERMISSIVE' AND cmd IN ('ALL','SELECT')
        AND ('zooka_service'=ANY(roles) OR 'public'=ANY(roles)) AND qual='true')
    FROM pg_catalog.pg_policies
    WHERE schemaname='public' AND tablename='AgentApproval'
  )
)`;

export const EFFECTIVE_OVERDUE_APPROVAL = `a.status='pending'
     AND a."createdAt" <= (transaction_timestamp() AT TIME ZONE 'UTC') - interval '24 hours'
     AND (a."taskId" IS NULL OR NOT EXISTS (
       SELECT 1 FROM public."AgentApproval" newer
       WHERE newer."organizationId"=a."organizationId" AND newer."taskId"=a."taskId"
         AND (newer."createdAt",newer.id)>(a."createdAt",a.id)
     ))`;

// The service must already be an authorized reader under forced RLS. No
// arguments, caller-selected time, task IDs, actor fields or executable input.
export function approvalCounterBody(digest) {
  return `SELECT CASE
 WHEN session_user='zooka_approval_reporter' AND current_user='zooka_service'
   AND ${APPROVAL_POLICY_DIGEST}='${reviewedApprovalDigest(digest)}'
   AND ${APPROVAL_SOURCE_OK}
   AND pg_catalog.row_security_active('public."AgentApproval"'::regclass)
 THEN (
   SELECT count(*)::integer FROM public."AgentApproval" a
   WHERE ${EFFECTIVE_OVERDUE_APPROVAL}
 ) END`;
}

export const APPROVAL_DELIVERY_OK = `EXISTS (
  SELECT 1 FROM pg_catalog.pg_class c
  WHERE c.oid='public.approval_alert_delivery'::regclass AND c.relkind='r'
    AND c.relpersistence='p' AND NOT c.relispartition AND c.relrowsecurity AND c.relforcerowsecurity
    AND c.relowner<>'zooka_platform'::regrole
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a
      ON a.attrelid=c.oid AND i.indkey[0]=a.attnum
      WHERE i.indrelid=c.oid AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indnkeyatts=1
        AND a.attname='alert_key' AND a.atttypid='text'::regtype AND a.attnotnull)
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid
      AND a.attname='next_attempt_at' AND a.atttypid='timestamptz'::regtype AND a.attnotnull AND NOT a.attisdropped)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) g WHERE g.grantee<>c.relowner)
    AND (SELECT count(*)=5 AND bool_and(g.grantee='zooka_platform'::regrole AND NOT g.is_grantable
      AND g.grantor=c.relowner AND (
        (g.privilege_type IN ('SELECT','INSERT') AND a.attname IN ('alert_key','next_attempt_at'))
        OR (g.privilege_type='UPDATE' AND a.attname='next_attempt_at')))
      FROM pg_catalog.pg_attribute a, LATERAL pg_catalog.aclexplode(a.attacl) g
      WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND g.grantee<>c.relowner)
    AND (SELECT count(*)=1 AND bool_and(policyname='approval_alert_delivery_platform'
        AND cmd='ALL' AND permissive='PERMISSIVE' AND roles=ARRAY['zooka_platform']::name[]
        AND qual=with_check AND qual=$deliverycheck$(alert_key = 'agent_approvals_pending_24h'::text)$deliverycheck$)
      FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='approval_alert_delivery')
)`;

export const APPROVAL_READER_OK = `(
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
    JOIN pg_catalog.pg_namespace n ON n.nspname='zooka_monitor'
    JOIN pg_catalog.pg_proc f ON f.pronamespace=n.oid
    WHERE r.rolname='zooka_approval_reporter'
      AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreatedb
        OR r.rolcreaterole OR r.rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid
        OR (m.roleid=r.oid AND (m.set_option OR m.inherit_option OR NOT m.admin_option)))
      AND f.proname='overdue_approvals_24h' AND f.pronargs=0
      AND n.nspowner=(SELECT relowner FROM pg_catalog.pg_class WHERE oid='public."AgentApproval"'::regclass)
      AND NOT has_schema_privilege('zooka_service',n.oid,'CREATE')
      AND f.proowner='zooka_service'::regrole AND f.prosecdef
      AND f.prokind='f' AND f.provolatile='s' AND NOT f.proretset
      AND f.prorettype='integer'::regtype AND f.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='sql')
      AND f.prosqlbody IS NULL AND f.prosrc=$2
      AND f.proconfig=ARRAY['search_path=pg_catalog, pg_temp','row_security=on']
      AND has_schema_privilege(r.oid,n.oid,'USAGE')
      AND has_function_privilege(r.oid,f.oid,'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) g
        WHERE g.grantee<>f.proowner AND (g.grantee<>r.oid OR g.is_grantable))
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) g
        WHERE g.grantee<>n.nspowner AND (g.grantee<>r.oid OR g.is_grantable OR g.privilege_type<>'USAGE'))
      AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace s
        WHERE has_schema_privilege(r.oid,s.oid,'CREATE') AND s.nspname !~ '^pg_(temp|toast_temp)_')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid=c.relnamespace
        WHERE s.nspname NOT IN ('pg_catalog','pg_toast','information_schema')
          AND s.nspname !~ '^pg_(temp|toast_temp)_' AND c.relkind IN ('r','p','v','m','f')
          AND (has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
            OR has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')))
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class seq JOIN pg_catalog.pg_namespace s ON s.oid=seq.relnamespace
        WHERE seq.relkind='S' AND s.nspname NOT IN ('pg_catalog','pg_toast','information_schema')
          AND s.nspname !~ '^pg_(temp|toast_temp)_' AND has_sequence_privilege(r.oid,seq.oid,'SELECT,UPDATE,USAGE'))
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace s ON s.oid=p.pronamespace
        WHERE s.nspname NOT IN ('pg_catalog','pg_toast','information_schema')
          AND s.nspname !~ '^pg_(temp|toast_temp)_' AND p.oid<>f.oid
          AND has_schema_privilege(r.oid,s.oid,'USAGE') AND has_function_privilege(r.oid,p.oid,'EXECUTE')
          AND (p.prosecdef OR p.prokind='p' OR
            (p.provolatile='v' AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype))))
  )
  AND ${APPROVAL_DELIVERY_OK}
)`;

export function reviewedApprovalDigest(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error("unreviewed_approval_policy");
  }
  return value;
}

const verified = `current_user=session_user AND current_user='zooka_approval_reporter'
  AND row_security_active('public."AgentApproval"'::regclass)
  AND ${APPROVAL_POLICY_DIGEST}=$1 AND ${APPROVAL_SOURCE_OK} AND ${APPROVAL_READER_OK}`;

function parameters(expected) {
  return [reviewedApprovalDigest(expected), approvalCounterBody(expected)];
}

// Prebuild verifies metadata only. The application additionally counts in the
// same snapshot as its own validation, with a second guard inside the routine.
export async function verifyAggregateReader(sql, expected) {
  const [row] = await sql.unsafe(
    `SELECT ${verified} AS verified`,
    parameters(expected)
  );
  return row?.verified === true;
}

export async function readVerifiedAggregate(sql, expected) {
  const [row] = await sql.unsafe(
    `SELECT CASE WHEN ${verified} THEN zooka_monitor.overdue_approvals_24h() END AS count`,
    parameters(expected)
  );
  return row?.count ?? null;
}
