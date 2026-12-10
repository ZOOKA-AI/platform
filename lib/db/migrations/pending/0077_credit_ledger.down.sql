-- Rollback for 0077. Forward-only guard.
--
-- The ledger is the record of credits customers paid for. Dropping it with rows would erase
-- balances and their history; refuse while rows exist. An empty table is dropped.
DO $$
DECLARE rows_present bigint;
BEGIN
  IF to_regclass('public."CreditLedger"') IS NOT NULL THEN
    LOCK TABLE public."CreditLedger" IN ACCESS EXCLUSIVE MODE;
    SELECT count(*) INTO rows_present FROM public."CreditLedger";
    IF rows_present > 0 THEN
      RAISE EXCEPTION 'forward_only: "CreditLedger" holds % row(s); rollback refused to discard them', rows_present
        USING HINT = 'Export the rows, delete them deliberately, or restore the pre-migration backup. See docs/release/ROLLBACK_PLAN.md.';
    END IF;
    DROP TABLE public."CreditLedger";
  END IF;
END $$;
