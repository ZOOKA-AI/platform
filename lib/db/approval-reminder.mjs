// Shared by the operator-reviewed PG17 transaction draft and the runtime caller.
import {
  APPROVAL_DELIVERY_OK,
  APPROVAL_POLICY_DIGEST,
  APPROVAL_SOURCE_OK,
  EFFECTIVE_OVERDUE_APPROVAL,
  reviewedApprovalDigest,
} from "./approval-aggregate.mjs";

export const REMINDER_BATCH_SIZE = 8;

export function reminderMode(value = process.env.APPROVAL_REMINDER_MODE) {
  if (!value || value === "legacy") {
    return "legacy";
  }
  if (value === "v2") {
    return "v2";
  }
  throw new Error("invalid_approval_reminder_mode");
}

// A NOT VALID check constrains every new legacy INSERT/UPDATE, including
// claims by 0382181. Only the explicit operator transition adds/removes it.
export const V2_FENCE = "approval_reminder_v2_active";
export const V2_ACTIVE = `EXISTS (SELECT FROM pg_constraint k
  WHERE k.conrelid='public.approval_alert_delivery'::regclass
    AND k.conname='${V2_FENCE}' AND k.contype='c'
    AND NOT k.convalidated AND pg_get_expr(k.conbin,k.conrelid)='false')`;

const PLATFORM_OK = `EXISTS (
  SELECT FROM pg_roles r WHERE r.rolname='zooka_platform'
    AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
    AND NOT has_schema_privilege(r.oid,'public','CREATE')
    AND NOT has_any_column_privilege(r.oid,'public."AgentApproval"','SELECT,INSERT,UPDATE,REFERENCES')
    AND NOT has_table_privilege(r.oid,'public."AgentApproval"','TRUNCATE,DELETE,TRIGGER,MAINTAIN')
)`;

// These checks also run inside the definer for direct SQL calls. A changed
// policy, hidden receipt, missing uniqueness or writable key can defeat dedup.
const OUTBOX_OK = `EXISTS (
  SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='zooka_reminder' AND c.relname='outbox'
    AND c.relkind='r' AND c.relpersistence='p' AND c.relrowsecurity AND c.relforcerowsecurity
    AND NOT (c.relhasrules OR c.relhassubclass OR c.relispartition)
    AND c.relowner=n.nspowner AND c.relowner=(SELECT relowner FROM pg_class WHERE oid='public."AgentApproval"'::regclass)
    AND c.relowner NOT IN ('zooka_service'::regrole,'zooka_platform'::regrole,'zooka_approval_reporter'::regrole)
    AND (SELECT count(*)=2 AND bool_and(g.grantee IN ('zooka_service'::regrole,'zooka_platform'::regrole)
        AND NOT g.is_grantable AND g.privilege_type='USAGE')
      FROM aclexplode(n.nspacl) g WHERE g.grantee<>n.nspowner)
    AND (SELECT count(*)=2 AND bool_and(g.grantee='zooka_service'::regrole AND NOT g.is_grantable
        AND g.privilege_type IN ('SELECT','INSERT'))
      FROM aclexplode(c.relacl) g WHERE g.grantee<>c.relowner)
    AND (SELECT count(*)=2 AND bool_and(a.attname IN ('retry_at','retired_at') AND g.grantee='zooka_service'::regrole
        AND NOT g.is_grantable AND g.privilege_type='UPDATE')
      FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) g WHERE a.attrelid=c.oid AND g.grantee<>c.relowner)
    AND (SELECT count(*)=4 AND bool_and(NOT a.atthasdef AND NOT a.attisdropped AND
        (a.attnum,a.attname,a.atttypid,a.attnotnull) IN (
          (1,'approval','uuid'::regtype,true),(2,'receipt','uuid'::regtype,true),
          (3,'retry_at','timestamptz'::regtype,false),(4,'retired_at','timestamptz'::regtype,false)))
      FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0)
    AND (SELECT count(*)=2 AND bool_and(i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate
        AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1
        AND ((i.indisprimary AND i.indkey='1'::int2vector) OR (NOT i.indisprimary AND i.indkey='2'::int2vector)))
      FROM pg_index i WHERE i.indrelid=c.oid)
    AND EXISTS (SELECT FROM pg_constraint fk
      JOIN pg_attribute parent ON parent.attrelid=fk.confrelid AND parent.attname='id' AND NOT parent.attisdropped
      WHERE fk.conrelid=c.oid AND fk.confrelid='public."AgentApproval"'::regclass
        AND current_setting('session_replication_role')='origin'
        AND fk.contype='f' AND fk.convalidated AND NOT fk.condeferrable AND fk.confdeltype='c'
        AND fk.confupdtype='a' AND fk.conkey=ARRAY[1]::smallint[] AND fk.confkey=ARRAY[parent.attnum]
        AND (SELECT count(*)=4 AND bool_and(t.tgisinternal AND t.tgenabled IN ('O','A'))
          FROM pg_trigger t WHERE t.tgconstraint=fk.oid)
        AND NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgconstraint<>fk.oid))
    AND (SELECT count(*)=1 AND bool_and(p.policyname='service_outbox' AND p.permissive='PERMISSIVE'
        AND p.cmd='ALL' AND p.roles=ARRAY['zooka_service']::name[] AND p.qual=p.with_check
        AND p.qual=$policy$(SESSION_USER = 'zooka_platform'::name)$policy$)
      FROM pg_policies p WHERE p.schemaname=n.nspname AND p.tablename=c.relname)
)`;

export function approvalReminderBody(digest) {
  return `DECLARE
  result jsonb;
BEGIN
  LOCK TABLE zooka_reminder.outbox IN ROW EXCLUSIVE MODE;
  IF (session_user='zooka_platform' AND current_user='zooka_service'
      AND row_security_active('public."AgentApproval"'::regclass)
      AND row_security_active('zooka_reminder.outbox'::regclass)
      AND ${V2_ACTIVE} AND ${PLATFORM_OK} AND ${OUTBOX_OK} AND ${APPROVAL_SOURCE_OK}
      AND ${APPROVAL_POLICY_DIGEST}='${reviewedApprovalDigest(digest)}') IS NOT TRUE THEN
    RAISE EXCEPTION 'approval_reminder_scope_unverified';
  END IF;

  IF retire IS NOT NULL THEN
    IF accepted IS NOT NULL THEN RAISE EXCEPTION 'invalid_reminder_operation'; END IF;
    -- A final negative relay attestation can settle only a decided request
    -- whose send lease has expired. Keep its outcome distinct from acceptance.
    WITH retired AS (
      UPDATE zooka_reminder.outbox o SET retry_at=NULL, retired_at=coalesce(o.retired_at,statement_timestamp())
      FROM public."AgentApproval" a WHERE a.id=o.approval AND o.receipt=retire
        AND a.status IN ('approved','rejected')
        AND (o.retry_at<=statement_timestamp() OR (o.retired_at IS NOT NULL AND o.retry_at IS NULL))
      RETURNING o.receipt
    ) SELECT jsonb_build_object('receipts',ARRAY(SELECT receipt FROM retired),'more',false) INTO result;
    RETURN result;
  END IF;

  IF accepted IS NOT NULL THEN
    -- A late acknowledgement is valid for every attempt with this receipt.
    WITH acknowledged AS (
      UPDATE zooka_reminder.outbox SET retry_at=NULL WHERE receipt=ANY(accepted) AND retired_at IS NULL
      RETURNING receipt
    ) SELECT jsonb_build_object('receipts',ARRAY(SELECT receipt FROM acknowledged),'more',false) INTO result;
    RETURN result;
  END IF;

  -- The PK serializes competing first claims. On conflict the winner's
  -- original random receipt survives, including after a lost HTTP response.
  WITH eligible AS (
    SELECT a.id AS approval, coalesce(o.retry_at,(a."createdAt" AT TIME ZONE 'UTC')+interval '24 hours') AS due
    FROM public."AgentApproval" a LEFT JOIN zooka_reminder.outbox o
      ON o.approval=a.id
    WHERE ${EFFECTIVE_OVERDUE_APPROVAL}
      AND (o.receipt IS NULL OR o.retry_at<=statement_timestamp())
    ORDER BY due, a.id
    LIMIT ${REMINDER_BATCH_SIZE + 1}
  ), claimed AS (
    INSERT INTO zooka_reminder.outbox AS o (approval,receipt,retry_at)
      SELECT approval,gen_random_uuid(),statement_timestamp()+interval '30 minutes' FROM eligible
      ORDER BY due,approval LIMIT ${REMINDER_BATCH_SIZE}
    ON CONFLICT (approval) DO UPDATE SET retry_at=excluded.retry_at
      WHERE o.retry_at<=statement_timestamp()
    RETURNING o.receipt
  ) SELECT jsonb_build_object('receipts',ARRAY(SELECT receipt FROM claimed),
      'more',(SELECT count(*)>${REMINDER_BATCH_SIZE} FROM eligible)) INTO result;
  RETURN result;
END`;
}

// Pin the callable itself before trusting *any* value returned to the sender.
// The schema has just this signature. The platform gets no outbox table ACL.
export const REMINDER_ROUTINE_OK = `EXISTS (
  SELECT FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
  WHERE n.nspname='zooka_reminder' AND f.proname='reminders'
    AND NOT EXISTS (SELECT FROM pg_proc other WHERE other.pronamespace=n.oid AND other.oid<>f.oid)
    AND NOT EXISTS (SELECT FROM pg_class other WHERE other.relnamespace=n.oid
      AND other.oid<>'zooka_reminder.outbox'::regclass
      AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid='zooka_reminder.outbox'::regclass AND i.indexrelid=other.oid))
    AND f.pronargs=2 AND f.proargtypes[0]='uuid[]'::regtype AND f.proargtypes[1]='uuid'::regtype
    AND f.proargnames=ARRAY['accepted','retire']::text[] AND f.pronargdefaults=0
    AND f.proowner='zooka_service'::regrole AND f.prokind='f' AND f.prosecdef AND NOT f.proretset
    AND f.provolatile='v' AND NOT f.proisstrict AND f.prorettype='jsonb'::regtype
    AND f.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql') AND f.prosrc=$1
    AND f.proconfig=ARRAY['search_path=pg_catalog, pg_temp','row_security=on']
    AND (SELECT count(*)=1 AND bool_and(g.grantee='zooka_platform'::regrole
        AND g.privilege_type='EXECUTE' AND NOT g.is_grantable)
      FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) g WHERE g.grantee<>f.proowner)
) AND ${PLATFORM_OK} AND ${OUTBOX_OK}`;

// Probe the release binding without reserving a receipt, fencing the legacy
// sender, or touching customer rows during a Preview build.
export async function verifyReminderOutbox(sql, reviewedDigest) {
  return sql.begin("read only", async (tx) => {
    await tx`SET LOCAL search_path=pg_catalog,pg_temp`;
    const [row] = await tx.unsafe(
      `SELECT current_user='zooka_platform' AND session_user=current_user
        AND ${V2_ACTIVE} AND ${APPROVAL_DELIVERY_OK} AND ${REMINDER_ROUTINE_OK}
        AND ${APPROVAL_SOURCE_OK} AND ${APPROVAL_POLICY_DIGEST}=$2 AS verified`,
      [approvalReminderBody(reviewedDigest), reviewedDigest]
    );
    return row?.verified === true;
  });
}

// Legacy Preview must be usable by the previous binary. It has no dependency
// on the reminder schema, but the named fence would reject its INSERT.
export function verifyPreviewReminderMode(sql, mode, digest) {
  if (mode === "v2") {
    return verifyReminderOutbox(sql, digest);
  }
  if (mode !== "legacy") {
    throw new Error("invalid_approval_reminder_mode");
  }
  return sql.begin("read only", async (tx) => {
    await tx`SET LOCAL search_path=pg_catalog,pg_temp`;
    const [row] = await tx.unsafe(
      `SELECT session_user=current_user AND current_user='zooka_platform'
        AND ${APPROVAL_DELIVERY_OK} AND NOT EXISTS (SELECT FROM pg_constraint
          WHERE conrelid='public.approval_alert_delivery'::regclass AND conname=$1) AS verified`,
      [V2_FENCE]
    );
    return row?.verified === true;
  });
}
