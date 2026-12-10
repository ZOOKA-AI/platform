-- Rollback is permitted only while all account-owned tables are empty.
-- A privileged migrator must be able to count rows without RLS filtering.
DO $rollback$
DECLARE
  relation text;
  occupied boolean;
  relations constant text[] := ARRAY['WorkspaceAccountBookingReceipt', 'WorkspaceAccountBooking',
    'WorkspaceAccountSlot', 'WorkspaceAccountService', 'WorkspaceAccountCommercialRecord'];
BEGIN
  PERFORM set_config('row_security', 'off', true);
  FOREACH relation IN ARRAY relations LOOP
    IF to_regclass(format('public.%I', relation)) IS NOT NULL THEN
      EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', relation);
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', relation) INTO occupied;
      IF occupied THEN
        RAISE EXCEPTION 'forward_only: % holds account records; rollback refused', relation;
      END IF;
    END IF;
  END LOOP;
  FOREACH relation IN ARRAY relations LOOP
    EXECUTE format('DROP TABLE IF EXISTS public.%I', relation);
  END LOOP;
  DROP FUNCTION IF EXISTS public.workspace_account_lock_catalog();
END $rollback$;
