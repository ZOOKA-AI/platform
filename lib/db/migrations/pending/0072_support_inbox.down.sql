-- Rollback for 0072. Removes only the two tables this migration created.
-- Forward-only guard.
--
-- Both tables hold real customer conversations, so dropping them while they hold
-- rows would delete support history and the record of what was sent to whom.
-- Data loss must be a decision, not a side effect of a zero exit code. The child
-- table is guarded and dropped first, because its foreign key points at the
-- parent.
DO $$
DECLARE rows_present bigint;
BEGIN
  IF to_regclass('public."SupportMessage"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM "SupportMessage"' INTO rows_present;
    IF rows_present > 0 THEN
      RAISE EXCEPTION 'forward_only: "SupportMessage" holds % row(s); rollback refused to discard them', rows_present
        USING HINT = 'Export the rows, delete them deliberately, or restore the pre-migration backup. See docs/release/ROLLBACK_PLAN.md.';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "SupportMessage";
--> statement-breakpoint
DO $$
DECLARE rows_present bigint;
BEGIN
  IF to_regclass('public."SupportConversation"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM "SupportConversation"' INTO rows_present;
    IF rows_present > 0 THEN
      RAISE EXCEPTION 'forward_only: "SupportConversation" holds % row(s); rollback refused to discard them', rows_present
        USING HINT = 'Export the rows, delete them deliberately, or restore the pre-migration backup. See docs/release/ROLLBACK_PLAN.md.';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "SupportConversation";
