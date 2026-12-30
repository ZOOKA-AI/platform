// Draft for review and isolated PG17 rehearsal. No connection or deployment entry point.
// Keep the legacy pending migration and both user-facing RLS policies unchanged.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  APPROVAL_POLICY_DIGEST,
  APPROVAL_READER_OK,
  APPROVAL_SOURCE_OK,
  approvalCounterBody,
  reviewedApprovalDigest,
} from "../../../lib/db/approval-aggregate.mjs";

function cooldownDDL() {
  // Share only the independently guarded cooldown table, never the legacy row grants.
  const pending = readFileSync(
    new URL(
      "../../../lib/db/migrations/pending/0093_approval_alert_monitor.sql",
      import.meta.url
    ),
    "utf8"
  ).replaceAll("\r\n", "\n");
  if (
    createHash("sha256").update(pending).digest("hex") !==
    "1732532fe86670e4fdd2518203a8c92759e53beba9579cc2796a2ecc5872743e"
  ) {
    throw new Error("review_updated_cooldown_ddl");
  }
  const start = pending.indexOf("-- One global cooldown,");
  if (start < 0) {
    throw new Error("missing_cooldown_contract");
  }
  return pending.slice(start);
}

// Returns a transaction body. An operator must independently confirm target,
// provenance, backup, privileges and policy digest before any hosted operation.
export function previewAggregateDraft(reviewedDigest) {
  const digest = reviewedApprovalDigest(reviewedDigest);
  const counter = approvalCounterBody(digest);
  const readerOk = APPROVAL_READER_OK.replace(
    "$2",
    () => `$counter$${counter}$counter$`
  );
  return `
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='8s';
SET LOCAL search_path=pg_catalog,public,pg_temp;
LOCK TABLE public."AgentApproval" IN SHARE ROW EXCLUSIVE MODE;
DO $prepare$
BEGIN
  IF (${APPROVAL_SOURCE_OK} AND ${APPROVAL_POLICY_DIGEST}='${digest}') IS NOT TRUE
    OR to_regrole('zooka_platform') IS NULL THEN
    RAISE EXCEPTION 'unverified_approval_source';
  END IF;
  IF to_regrole('zooka_approval_reporter') IS NULL THEN
    CREATE ROLE zooka_approval_reporter NOLOGIN NOINHERIT NOSUPERUSER
      NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  IF to_regnamespace('zooka_monitor') IS NULL THEN
    IF current_user::regrole<>(SELECT relowner FROM pg_catalog.pg_class WHERE oid='public."AgentApproval"'::regclass)
      OR NOT pg_has_role(current_user,'zooka_service','SET')
      OR NOT has_database_privilege(current_user,current_database(),'CREATE') THEN
      RAISE EXCEPTION 'unverified_approval_installer';
    END IF;
    CREATE SCHEMA zooka_monitor;
    REVOKE ALL ON SCHEMA zooka_monitor FROM PUBLIC;
    CREATE FUNCTION zooka_monitor.overdue_approvals_24h() RETURNS integer
      LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path=pg_catalog,pg_temp SET row_security=on
      AS $counter$${counter}$counter$;
    REVOKE ALL ON FUNCTION zooka_monitor.overdue_approvals_24h() FROM PUBLIC;
    GRANT USAGE ON SCHEMA zooka_monitor TO zooka_approval_reporter;
    GRANT EXECUTE ON FUNCTION zooka_monitor.overdue_approvals_24h() TO zooka_approval_reporter;
    -- PG17 requires CREATE for the recipient of an ownership transfer.
    -- The schema is new and private. No CREATE grant survives this transaction.
    GRANT CREATE ON SCHEMA zooka_monitor TO zooka_service;
    ALTER FUNCTION zooka_monitor.overdue_approvals_24h() OWNER TO zooka_service;
    REVOKE CREATE ON SCHEMA zooka_monitor FROM zooka_service;
  END IF;
END
$prepare$;
${cooldownDDL()}
DO $verify$
BEGIN
  IF (${readerOk} AND ${APPROVAL_POLICY_DIGEST}='${digest}') IS NOT TRUE THEN
    RAISE EXCEPTION 'unverified_approval_reader';
  END IF;
END
$verify$;`;
}
