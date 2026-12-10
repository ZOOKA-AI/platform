-- 0075: close the gaps left by 0074's name pattern for engineer_ro.
--
-- Found by the read-only schema parity check against production (#344, run 46790405394):
-- engineer_ro still holds SELECT on tables that store third-party connection tokens and
-- agent memory, because 0074 matched names like "oauth|token|secret" and memory only at
-- the start of a name. Missed in production: GoogleDriveConnection, N8nConnection,
-- TikTokConnection, integration_connection, agent_memory.
-- RLS already hides their rows from engineer_ro (no policy admits it), so this removes
-- the grant itself — the owner's rule is no engineer access to customer data at all.
--
-- Idempotent; only REVOKEs from engineer_ro; no data is read or changed.
-- Reverse: 0075_engineer_ro_connections_and_memory.down.sql (re-grants SELECT).
DO $$
DECLARE
  t record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engineer_ro') THEN
    FOR t IN
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p')
        AND c.relname ~* '(connection|memory|credential|token|secret|oauth|apikey|api_key)'
    LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM engineer_ro', t.relname);
    END LOOP;
  END IF;
END $$;
