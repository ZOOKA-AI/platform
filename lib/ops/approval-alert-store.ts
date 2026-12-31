import "server-only";

import {
  APPROVAL_DELIVERY_OK,
  readVerifiedAggregate,
} from "@/lib/db/approval-aggregate.mjs";
import {
  approvalReminderBody,
  REMINDER_BATCH_SIZE,
  REMINDER_ROUTINE_OK,
  reminderMode,
  V2_ACTIVE,
} from "@/lib/db/approval-reminder.mjs";
import { withApprovalReporterClient } from "@/lib/db/approval-reporter-client";
import { sameDatabaseTarget } from "@/lib/db/connection-policy";
import {
  platformDatabaseUrl,
  withPlatformClient,
} from "@/lib/db/platform-client";

import { verifiedUndeliveredReceipt } from "./approval-reminder-relay";

export const APPROVAL_AGE_EVENT = "agent_approvals_pending_24h";

/** Reads only the effective pending count through the dedicated reporter. */
export async function countOverdueApprovals(
  cutoff: Date
): Promise<number | null> {
  return withApprovalReporterClient(async (tx) => {
    const reviewed = process.env.APPROVAL_REPORTER_POLICY_SHA256;
    const restrictedPreview =
      process.env.VERCEL_ENV === "preview" &&
      process.env.VERCEL_GIT_COMMIT_REF === "codex/zooka-v6-qa";
    if (
      restrictedPreview ||
      reviewed !== undefined ||
      reminderMode() === "v2"
    ) {
      return reviewed ? readVerifiedAggregate(tx, reviewed) : null;
    }
    const [row] = await tx<{ count: number | null }[]>`
        SELECT CASE WHEN EXISTS (
          SELECT 1 FROM pg_roles r
          WHERE r.rolname = current_user
            AND current_user = 'zooka_approval_reporter'
            AND session_user = current_user
            AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolinherit OR
              r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
            AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid
              OR (m.roleid = r.oid AND (m.set_option OR m.inherit_option OR NOT m.admin_option)))
            AND row_security_active('public."AgentApproval"'::regclass)
            AND EXISTS (SELECT 1 FROM pg_class
              WHERE oid = 'public."AgentApproval"'::regclass AND relforcerowsecurity)
            AND EXISTS (SELECT 1 FROM pg_policies
              WHERE schemaname = 'public' AND tablename = 'AgentApproval'
                AND policyname = 'approval_reporter_select' AND cmd = 'SELECT'
                AND permissive = 'PERMISSIVE'
                AND roles = ARRAY['zooka_approval_reporter']::name[] AND qual = 'true')
            AND NOT EXISTS (SELECT 1 FROM pg_policies
              WHERE schemaname = 'public' AND tablename = 'AgentApproval'
                AND permissive = 'RESTRICTIVE')
            AND NOT EXISTS (SELECT 1 FROM pg_attribute a
              WHERE a.attrelid = 'public."AgentApproval"'::regclass
                AND a.attnum > 0 AND NOT a.attisdropped
                AND has_column_privilege(current_user, a.attrelid, a.attnum, 'SELECT')
                AND a.attname NOT IN ('id', 'taskId', 'organizationId', 'status', 'createdAt'))
            AND NOT has_any_column_privilege(current_user, 'public."AgentApproval"', 'INSERT')
            AND NOT has_any_column_privilege(current_user, 'public."AgentApproval"', 'UPDATE')
            AND NOT has_any_column_privilege(current_user, 'public."AgentApproval"', 'REFERENCES')
            AND NOT has_table_privilege(current_user, 'public."AgentApproval"', 'DELETE')
            AND NOT has_table_privilege(current_user, 'public."AgentApproval"', 'TRUNCATE')
            AND NOT has_table_privilege(current_user, 'public."AgentApproval"', 'TRIGGER')
            AND NOT CASE WHEN current_setting('server_version_num')::int >= 170000
              THEN has_table_privilege(current_user, 'public."AgentApproval"', 'MAINTAIN') ELSE false END
            AND NOT EXISTS (
              SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname NOT IN ('pg_catalog', 'pg_toast', 'information_schema')
                AND n.nspname !~ '^pg_(temp|toast_temp)_'
                AND c.relkind IN ('r','p','v','m','f')
                AND c.oid <> 'public."AgentApproval"'::regclass
                AND has_schema_privilege(current_user, n.oid, 'USAGE')
                AND (has_any_column_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                  OR has_table_privilege(current_user, c.oid, 'DELETE,TRUNCATE,TRIGGER')
                  OR CASE WHEN current_setting('server_version_num')::int >= 170000
                    THEN has_table_privilege(current_user, c.oid, 'MAINTAIN') ELSE false END)
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname NOT IN ('pg_catalog', 'pg_toast', 'information_schema')
                AND n.nspname !~ '^pg_(temp|toast_temp)_'
                AND has_schema_privilege(current_user, n.oid, 'USAGE')
                AND has_function_privilege(current_user, p.oid, 'EXECUTE')
                AND (p.prosecdef OR p.prokind = 'p' OR
                  (p.provolatile = 'v' AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)))
            )
        ) THEN (
          SELECT count(*)::int FROM public."AgentApproval" a
          WHERE a.status = 'pending' AND a."createdAt" <= ${cutoff.toISOString()}::text::timestamp
            AND (a."taskId" IS NULL OR NOT EXISTS (
              SELECT 1 FROM public."AgentApproval" newer
              WHERE newer."organizationId" = a."organizationId" AND newer."taskId" = a."taskId"
                AND (newer."createdAt", newer.id) > (a."createdAt", a.id)
            ))
        ) END AS count
    `;
    return row?.count ?? null;
  });
}

/** The scheduler role atomically claims the delivery window before attempting HTTP. */
export async function claimApprovalAlert(): Promise<boolean> {
  const reporter = process.env.DATABASE_URL_APPROVAL_REPORTER;
  const scheduler = platformDatabaseUrl();
  if (!reporter || !scheduler || !sameDatabaseTarget(reporter, scheduler)) {
    throw new Error("approval_alert_delivery_database_mismatch");
  }

  return withPlatformClient(
    async (sql) => {
      const [row] = await sql<{ allowed: boolean; claimed: boolean }[]>`
      WITH caller AS (
        SELECT current_user = 'zooka_platform'
          AND session_user = current_user
          AND row_security_active('public.approval_alert_delivery'::regclass)
          AND ${sql.unsafe(APPROVAL_DELIVERY_OK)} AS allowed
      ), claim AS (
        INSERT INTO public.approval_alert_delivery AS delivery (alert_key, next_attempt_at)
        SELECT ${APPROVAL_AGE_EVENT}, statement_timestamp() + interval '30 minutes'
        FROM caller WHERE allowed
        ON CONFLICT (alert_key) DO UPDATE SET next_attempt_at = excluded.next_attempt_at
          WHERE delivery.next_attempt_at <= statement_timestamp()
        RETURNING alert_key
      )
      SELECT allowed, EXISTS (SELECT 1 FROM claim) AS claimed FROM caller
    `;
      if (!row?.allowed) {
        throw new Error("approval_alert_delivery_scope_unverified");
      }
      return row.claimed;
    },
    { connectSeconds: 5, statementMs: 4000, lockMs: 1000 }
  );
}

/** Null leases a bounded batch. Acknowledging receipts makes them terminal. */
export async function approvalReminderReceipts(
  accepted: string[] | null
): Promise<{ receipts: string[]; more: boolean }> {
  return reminderOperation(accepted, null);
}

export async function reconcileUndeliveredReminder(key: string): Promise<void> {
  const receipt = await verifiedUndeliveredReceipt(key);
  const batch = await reminderOperation(null, receipt);
  if (batch.receipts.length !== 1 || batch.receipts[0] !== receipt) {
    throw new Error("approval_reminder_retirement_ineligible");
  }
}

async function reminderOperation(
  accepted: string[] | null,
  retire: string | null
) {
  const body = approvalReminderBody(
    process.env.APPROVAL_REPORTER_POLICY_SHA256
  );
  const reporter = process.env.DATABASE_URL_APPROVAL_REPORTER;
  const scheduler = platformDatabaseUrl();
  if (!reporter || !scheduler || !sameDatabaseTarget(reporter, scheduler)) {
    throw new Error("approval_alert_delivery_database_mismatch");
  }

  return withPlatformClient(
    (sql) =>
      sql.begin(retire ? "isolation level serializable" : "", async (tx) => {
        await tx`SET LOCAL search_path=pg_catalog,pg_temp`;
        const [row] = await tx.unsafe<
          { batch: { receipts: string[]; more: boolean } | null }[]
        >(
          `SELECT CASE WHEN session_user=current_user AND current_user='zooka_platform'
            AND ${V2_ACTIVE} AND ${APPROVAL_DELIVERY_OK} AND ${REMINDER_ROUTINE_OK}
          THEN zooka_reminder.reminders($2::uuid[], $3::uuid) END AS batch`,
          [body, accepted === null ? null : tx.array(accepted, 2950), retire]
        );
        const batch = row?.batch;
        if (
          !batch ||
          typeof batch.more !== "boolean" ||
          !Array.isArray(batch.receipts) ||
          batch.receipts.length > REMINDER_BATCH_SIZE ||
          // A concurrent tenant erasure can remove an acknowledged mapping.
          // Commit the others and never recreate the erased approval.
          (accepted &&
            batch.receipts.some((receipt) => !accepted.includes(receipt)))
        ) {
          throw new Error("approval_alert_delivery_scope_unverified");
        }
        return batch;
      }),
    { connectSeconds: 5, statementMs: 4000, lockMs: 1000 }
  );
}
