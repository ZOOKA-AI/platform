-- Rollback for 0076. Forward-only guard.
--
-- Dropping PlatformFlag while it holds a row would silently discard a stored emergency stop (and who set
-- it and why). Refuse while rows are present; an empty table is dropped. Nothing else references it.
DO $$
DECLARE rows_present bigint;
BEGIN
  IF to_regclass('public."PlatformFlag"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM "PlatformFlag"' INTO rows_present;
    IF rows_present > 0 THEN
      RAISE EXCEPTION 'forward_only: "PlatformFlag" holds % row(s); rollback refused to discard them', rows_present
        USING HINT = 'Export the rows, delete them deliberately, or restore the pre-migration backup. See docs/release/ROLLBACK_PLAN.md.';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "PlatformFlag";
