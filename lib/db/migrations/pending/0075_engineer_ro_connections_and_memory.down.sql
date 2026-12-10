-- Reverse of 0075: restore engineer_ro SELECT on the tables 0075 revoked.
DO $$
DECLARE
  t record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engineer_ro') THEN
    FOR t IN
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND c.relname IN ('GoogleDriveConnection', 'N8nConnection', 'TikTokConnection', 'integration_connection', 'agent_memory')
    LOOP
      EXECUTE format('GRANT SELECT ON public.%I TO engineer_ro', t.relname);
    END LOOP;
  END IF;
END $$;
