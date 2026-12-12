-- Refuse to destroy a person's provider authorization during rollback.
DO $$
BEGIN
  IF to_regclass('public.personal_integration_connection') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.personal_integration_connection LIMIT 1) THEN
      RAISE EXCEPTION 'personal integration rollback refused: connection data exists';
    END IF;
    DROP TABLE public.personal_integration_connection;
  END IF;
END $$;
