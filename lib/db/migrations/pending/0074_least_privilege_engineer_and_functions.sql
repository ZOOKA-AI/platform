-- Least privilege, from the 2026-11-30 production audit (#344). Owner decision:
-- engineer access must not read customer data across tenants.
-- Reversible: ALTER ROLE engineer_ro BYPASSRLS; GRANT SELECT ... restores the old state.
-- No data is read, changed or deleted.

-- 1) engineer_ro: no RLS bypass, no writes, no sensitive tables.
DO $$
DECLARE t record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engineer_ro') THEN
    ALTER ROLE engineer_ro NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    -- It was read-only already; make that explicit so a later grant cannot widen it silently.
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM engineer_ro;
    -- Conversations, files, profiles, credentials, tokens, secrets, mail and support threads.
    FOR t IN
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p')
        AND (c.relname ~* '(secret|token|credential|oauth|otp|password|session|account|apikey|api_key|key$)'
          OR c.relname ~* '^(user|message|message_v2|chat|document|suggestion|stream|vote|vote_v2|file|upload)$'
          OR c.relname ~* '^(mail|support|memory|agentmemory|workspacefile|lead|affiliate|referral)')
    LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM engineer_ro', t.relname);
    END LOOP;
  END IF;
END $$;

-- 2) SECURITY DEFINER membership helpers: callable by the app roles that evaluate
--    RLS policies, never by Supabase's anonymous REST roles (they answered
--    "is user X a member of org Y" to anyone holding the anon key).
DO $$
DECLARE f record; r text;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
      AND p.proname IN ('app_is_member', 'app_is_org_member', 'app_is_owner')
  LOOP
    -- Grant first, so a role that relied on PUBLIC keeps working.
    FOREACH r IN ARRAY ARRAY['zooka_app', 'zooka_runtime', 'engineer_ro', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f.sig, r);
      END IF;
    END LOOP;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I', f.sig, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 3) Root cause: objects postgres creates in public must not be handed to the REST roles.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM authenticated;
  END IF;
END $$;
