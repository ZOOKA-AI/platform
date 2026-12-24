-- Refuse to discard grants, including revoked records and rows hidden by RLS.
DO $$
BEGIN
  IF to_regclass('public."personal_integration_connection"') IS NOT NULL THEN
    LOCK TABLE public.personal_integration_connection IN ACCESS EXCLUSIVE MODE;
    IF pg_catalog.row_security_active('public.personal_integration_connection'::regclass) THEN
      RAISE EXCEPTION 'forward_only: rollback requires full row visibility';
    END IF;
    IF EXISTS (SELECT 1 FROM public.personal_integration_connection LIMIT 1) THEN
      RAISE EXCEPTION 'forward_only: personal integration rollback refused because connection data exists';
    END IF;
    DROP TABLE public.personal_integration_connection;
  END IF;
END $$;
