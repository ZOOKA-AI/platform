-- Check every table before removing any dependency. Locks last through COMMIT.
BEGIN;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF to_regclass('public."WorkspaceAccountBookingReceipt"') IS NOT NULL THEN
    LOCK TABLE public."WorkspaceAccountBookingReceipt" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public."WorkspaceAccountBookingReceipt") THEN
      RAISE EXCEPTION 'forward_only: "WorkspaceAccountBookingReceipt" holds rows; rollback refused to discard them';
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."WorkspaceAccountBooking"') IS NOT NULL THEN
    LOCK TABLE public."WorkspaceAccountBooking" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public."WorkspaceAccountBooking") THEN
      RAISE EXCEPTION 'forward_only: "WorkspaceAccountBooking" holds rows; rollback refused to discard them';
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."WorkspaceAccountSlot"') IS NOT NULL THEN
    LOCK TABLE public."WorkspaceAccountSlot" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public."WorkspaceAccountSlot") THEN
      RAISE EXCEPTION 'forward_only: "WorkspaceAccountSlot" holds rows; rollback refused to discard them';
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."WorkspaceAccountService"') IS NOT NULL THEN
    LOCK TABLE public."WorkspaceAccountService" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public."WorkspaceAccountService") THEN
      RAISE EXCEPTION 'forward_only: "WorkspaceAccountService" holds rows; rollback refused to discard them';
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."WorkspaceAccountCommercialRecord"') IS NOT NULL THEN
    LOCK TABLE public."WorkspaceAccountCommercialRecord" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public."WorkspaceAccountCommercialRecord") THEN
      RAISE EXCEPTION 'forward_only: "WorkspaceAccountCommercialRecord" holds rows; rollback refused to discard them';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS public."WorkspaceAccountBookingReceipt";
DROP TABLE IF EXISTS public."WorkspaceAccountBooking";
DROP TABLE IF EXISTS public."WorkspaceAccountSlot";
DROP TABLE IF EXISTS public."WorkspaceAccountService";
DROP TABLE IF EXISTS public."WorkspaceAccountCommercialRecord";
DROP FUNCTION IF EXISTS public.workspace_account_lock_catalog();
COMMIT;
