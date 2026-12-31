// Offline SQL generator for operator review and disposable PG17 rehearsal.
import { pathToFileURL } from "node:url";
import {
  APPROVAL_POLICY_DIGEST,
  APPROVAL_READER_OK,
  APPROVAL_SOURCE_OK,
  approvalCounterBody,
  EFFECTIVE_OVERDUE_APPROVAL,
  reviewedApprovalDigest,
} from "../../../lib/db/approval-aggregate.mjs";
import {
  approvalReminderBody,
  REMINDER_ROUTINE_OK,
  V2_ACTIVE,
  V2_FENCE,
} from "../../../lib/db/approval-reminder.mjs";

export function reminderOutboxDraft(reviewedDigest) {
  const digest = reviewedApprovalDigest(reviewedDigest);
  const body = approvalReminderBody(digest);
  const readerOk = APPROVAL_READER_OK.replace(
    "$2",
    () => `$counter$${approvalCounterBody(digest)}$counter$`
  );
  const routineOk = REMINDER_ROUTINE_OK.replace(
    "$1",
    () => `$reminder$${body}$reminder$`
  );
  return `
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='8s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE public."AgentApproval" IN SHARE ROW EXCLUSIVE MODE;
DO $install$
BEGIN
  IF (current_user::regrole=(SELECT relowner FROM pg_class WHERE oid='public."AgentApproval"'::regclass)
      AND pg_has_role(current_user,'zooka_service','SET')
      AND ${APPROVAL_SOURCE_OK} AND ${APPROVAL_POLICY_DIGEST}='${digest}'
      AND ${readerOk}) IS NOT TRUE THEN
    RAISE EXCEPTION 'approval_reminder_prerequisite_unverified';
  END IF;
  IF to_regnamespace('zooka_reminder') IS NULL THEN
    CREATE SCHEMA zooka_reminder;
    REVOKE ALL ON SCHEMA zooka_reminder FROM PUBLIC;
    CREATE TABLE zooka_reminder.outbox (
      approval uuid PRIMARY KEY REFERENCES public."AgentApproval"(id) ON DELETE CASCADE,
      receipt uuid UNIQUE NOT NULL,
      retry_at timestamptz,
      retired_at timestamptz
    );
    REVOKE ALL ON zooka_reminder.outbox FROM PUBLIC;
    ALTER TABLE zooka_reminder.outbox ENABLE ROW LEVEL SECURITY;
    ALTER TABLE zooka_reminder.outbox FORCE ROW LEVEL SECURITY;
    CREATE POLICY service_outbox ON zooka_reminder.outbox TO zooka_service
      USING (session_user='zooka_platform') WITH CHECK (session_user='zooka_platform');
    GRANT SELECT, INSERT, UPDATE (retry_at,retired_at) ON zooka_reminder.outbox TO zooka_service;
    GRANT USAGE ON SCHEMA zooka_reminder TO zooka_service,zooka_platform;

    CREATE FUNCTION zooka_reminder.reminders(accepted uuid[], retire uuid) RETURNS jsonb
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER
      SET search_path=pg_catalog,pg_temp SET row_security=on
      AS $reminder$${body}$reminder$;
    REVOKE ALL ON FUNCTION zooka_reminder.reminders(uuid[],uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION zooka_reminder.reminders(uuid[],uuid) TO zooka_platform;
    GRANT CREATE ON SCHEMA zooka_reminder TO zooka_service;
    ALTER FUNCTION zooka_reminder.reminders(uuid[],uuid) OWNER TO zooka_service;
    REVOKE CREATE ON SCHEMA zooka_reminder FROM zooka_service;
  END IF;
  IF (${routineOk} AND ${readerOk}) IS NOT TRUE THEN
    RAISE EXCEPTION 'approval_reminder_contract_unverified';
  END IF;
END
$install$;`;
}

// Run as the reviewed installer after stopping and draining all senders. The
// temporary validated checks scan every row even under forced RLS. All locks,
// checks and the legacy-writer fence are one operator-owned transaction.
export function reminderHandoverDraft(reviewedDigest, direction) {
  if (!["activate", "rollback"].includes(direction)) {
    throw new Error("unknown_approval_handover");
  }
  const digest = reviewedApprovalDigest(reviewedDigest);
  const activate = direction === "activate";
  const routine = REMINDER_ROUTINE_OK.replace(
    "$1",
    () => `$body$${approvalReminderBody(digest)}$body$`
  );
  const reader = APPROVAL_READER_OK.replace(
    "$2",
    () => `$counter$${approvalCounterBody(digest)}$counter$`
  );
  return `
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='8s';
LOCK TABLE public.approval_alert_delivery, public."AgentApproval", zooka_reminder.outbox IN ACCESS EXCLUSIVE MODE;
DO $handover$
DECLARE installer name := current_user;
BEGIN
  IF (current_user::regrole=(SELECT relowner FROM pg_class WHERE oid='zooka_reminder.outbox'::regclass)
      AND ${reader} AND ${routine}
      AND ${activate ? "NOT" : ""} ${V2_ACTIVE}) IS NOT TRUE THEN
    RAISE EXCEPTION 'approval_handover_state_unverified';
  END IF;
  SET LOCAL ROLE zooka_service;
  IF (row_security_active('public."AgentApproval"'::regclass) AND ${APPROVAL_SOURCE_OK}
      AND ${APPROVAL_POLICY_DIGEST}='${digest}') IS NOT TRUE THEN
    RAISE EXCEPTION 'approval_handover_source_unverified';
  END IF;
  IF EXISTS (SELECT FROM public."AgentApproval" a WHERE ${EFFECTIVE_OVERDUE_APPROVAL}) THEN
    RAISE EXCEPTION 'approval_handover_overdue_backlog';
  END IF;
  EXECUTE format('SET LOCAL ROLE %I',installer);
  ALTER TABLE zooka_reminder.outbox ADD CONSTRAINT handover_no_unsettled CHECK (retry_at IS NULL);
  ALTER TABLE zooka_reminder.outbox DROP CONSTRAINT handover_no_unsettled;
  EXECUTE format('ALTER TABLE public.approval_alert_delivery ADD CONSTRAINT handover_window_elapsed CHECK (next_attempt_at <= %L::timestamptz)',statement_timestamp());
  ALTER TABLE public.approval_alert_delivery DROP CONSTRAINT handover_window_elapsed;
  ALTER TABLE public.approval_alert_delivery ${
    activate
      ? `ADD CONSTRAINT ${V2_FENCE} CHECK (false) NOT VALID`
      : `DROP CONSTRAINT ${V2_FENCE}`
  };
END
$handover$;`;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [action, digest, confirmation] = process.argv.slice(2);
  if (
    action !== "prepare" &&
    confirmation !== "--senders-drained-and-relay-reconciled"
  ) {
    throw new Error("drain_senders_and_reconcile_relay_before_handover");
  }
  const sql =
    action === "prepare"
      ? reminderOutboxDraft(digest)
      : reminderHandoverDraft(digest, action);
  process.stdout.write(`BEGIN;\n${sql}\nCOMMIT;\n`);
}
