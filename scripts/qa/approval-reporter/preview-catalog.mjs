// Emit a catalog query only. This script never connects or registers the result.
import {
  APPROVAL_POLICY_DIGEST,
  APPROVAL_SOURCE_OK,
} from "../../../lib/db/approval-aggregate.mjs";

process.stdout.write(`-- PG17. Independently identify the isolated QA project first.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';
SET LOCAL search_path=pg_catalog,public,pg_temp;
SELECT
  ${APPROVAL_SOURCE_OK} AS source_compatible,
  ${APPROVAL_POLICY_DIGEST} AS policy_sha256,
  (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')) AS public_tables,
  to_regrole('zooka_approval_reporter') IS NOT NULL AS reporter_exists,
  to_regrole('zooka_platform') IS NOT NULL AS platform_exists,
  to_regnamespace('zooka_monitor') IS NOT NULL AS monitor_schema_exists,
  to_regclass('public.approval_alert_delivery') IS NOT NULL AS cooldown_exists;
ROLLBACK;
`);
