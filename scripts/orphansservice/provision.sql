-- Execute only in the independently provisioned Orphansservice Supabase database.
-- The operator sets the runtime password and explicitly enrolls verified Base44 issuer/subject pairs.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
  IF to_regclass('public."Organization"') IS NOT NULL OR to_regclass('public."User"') IS NOT NULL OR to_regclass('public."Chat"') IS NOT NULL THEN
    RAISE EXCEPTION 'refusing platform database';
  END IF;
  IF to_regclass('auth.users') IS NULL THEN RAISE EXCEPTION 'dedicated Supabase Auth schema required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_runtime') THEN
    CREATE ROLE zooka_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'dedicated nonadministrative runtime role required';
  END IF;
END $guard$;
\ir store.sql
\ir ../../lib/db/migrations/pending/0086_workspace_account_records.sql
DO $constraints$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['WorkspaceAccountService','WorkspaceAccountSlot','WorkspaceAccountBooking','WorkspaceAccountBookingReceipt','WorkspaceAccountCommercialRecord'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dedicated_orphans_route' AND conrelid = format('public.%I',relation)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT dedicated_orphans_route CHECK ("routeScope" = ''/orphansservice'')',relation);
    END IF;
  END LOOP;
END $constraints$;
\ir workflow.sql
COMMIT;
