-- Optional, read-only Supabase compatibility views. Chat and Message_v2
-- remain the data source and retain their existing row-level security.
-- The trusted application tenant transaction sets both current identities.

BEGIN;

CREATE OR REPLACE VIEW public.chat_sessions
WITH (security_invoker = true, security_barrier = true) AS
SELECT
  c.id,
  c."organizationId" AS organization_id,
  c."userId" AS user_id,
  c.title,
  c.visibility,
  c."createdAt" AS created_at,
  '/'::text AS route_scope
FROM public."Chat" AS c
WHERE c."deletedAt" IS NULL
  AND c."organizationId" = nullif(current_setting('app.organization_id', true), '')::uuid
  AND c."userId" = nullif(current_setting('app.user_id', true), '')::uuid;

CREATE OR REPLACE VIEW public.chat_messages
WITH (security_invoker = true, security_barrier = true) AS
SELECT
  m.id,
  m."chatId" AS session_id,
  c.organization_id,
  c.user_id,
  m.role,
  m.parts,
  m.attachments,
  m."createdAt" AS created_at,
  c.route_scope
FROM public."Message_v2" AS m
INNER JOIN public.chat_sessions AS c ON c.id = m."chatId";

REVOKE ALL ON public.chat_sessions, public.chat_messages FROM PUBLIC;

DO $$
DECLARE
  grantee_name text;
BEGIN
  -- Supabase can grant default privileges at view creation. Preserve only
  -- the normal owner privileges, then allow one constrained read-only role.
  FOR grantee_name IN
    SELECT DISTINCT r.rolname
    FROM pg_class AS v
    CROSS JOIN LATERAL aclexplode(v.relacl) AS acl
    JOIN pg_roles AS r ON r.oid = acl.grantee
    WHERE v.oid IN ('public.chat_sessions'::regclass, 'public.chat_messages'::regclass)
      AND acl.grantee <> v.relowner
  LOOP
    EXECUTE format('REVOKE ALL ON public.chat_sessions, public.chat_messages FROM %I', grantee_name);
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'zooka_runtime' AND NOT rolsuper AND NOT rolbypassrls
  ) THEN
    GRANT SELECT ON public.chat_sessions, public.chat_messages TO zooka_runtime;
  END IF;
END $$;

COMMIT;
