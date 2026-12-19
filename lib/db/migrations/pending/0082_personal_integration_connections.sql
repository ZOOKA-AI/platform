-- Personal provider consent is separate from legacy workspace connections.
-- No data is copied or attributed from connected_by: it was not an owner key.
CREATE TABLE IF NOT EXISTS public.personal_integration_connection (
  organization_id uuid NOT NULL REFERENCES public."Organization"(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  provider_id varchar(64) NOT NULL,
  connection_id uuid NOT NULL DEFAULT gen_random_uuid(),
  source varchar(16) NOT NULL CHECK (source IN ('token', 'oauth', 'n8n')),
  encrypted_tokens text NOT NULL,
  account_id text,
  account_email text,
  display_name text,
  avatar_url text,
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  expires_at timestamp,
  status varchar(16) NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'expired', 'error', 'revoked')),
  last_used_at timestamp,
  last_error text,
  revoked_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, provider_id),
  CONSTRAINT personal_integration_connection_member_fk
    FOREIGN KEY (organization_id, user_id)
    REFERENCES public."OrganizationMember"("organizationId", "userId") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS personal_integration_connection_actor_idx
  ON public.personal_integration_connection (organization_id, user_id);

ALTER TABLE public.personal_integration_connection ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS personal_integration_connection_owner ON public.personal_integration_connection;
CREATE POLICY personal_integration_connection_owner
  ON public.personal_integration_connection FOR ALL
  USING (
    organization_id::text = current_setting('app.organization_id', true)
    AND user_id::text = current_setting('app.user_id', true)
    AND user_id::text = public.app_tenant_subject()
    AND public.app_is_org_member(current_setting('app.organization_id', true))
  )
  WITH CHECK (
    organization_id::text = current_setting('app.organization_id', true)
    AND user_id::text = current_setting('app.user_id', true)
    AND user_id::text = public.app_tenant_subject()
    AND public.app_is_org_member(current_setting('app.organization_id', true))
  );

REVOKE ALL ON public.personal_integration_connection FROM PUBLIC;
-- Supabase and diagnostic roles may receive default grants. Remove them
-- explicitly both on creation and when replaying this migration.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.personal_integration_connection FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.personal_integration_connection FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engineer_ro') THEN
    REVOKE ALL ON public.personal_integration_connection FROM engineer_ro;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.personal_integration_connection FROM service_role;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_integration_connection TO zooka_app, zooka_runtime;
