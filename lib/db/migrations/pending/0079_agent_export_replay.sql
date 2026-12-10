CREATE TABLE IF NOT EXISTS public."AgentExportReplay" (
  "organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL REFERENCES public."User"("id") ON DELETE CASCADE,
  "requestKey" uuid NOT NULL,
  "fingerprint" text NOT NULL CHECK (length("fingerprint") = 64),
  "responseBody" text NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "requestKey")
);

ALTER TABLE public."AgentExportReplay" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AgentExportReplay" FROM PUBLIC;
-- Supabase roles; absent on plain PostgreSQL (CI), so revoked only where they exist.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public."AgentExportReplay" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public."AgentExportReplay" FROM authenticated;
  END IF;
END $$;
GRANT SELECT, INSERT ON public."AgentExportReplay" TO zooka_app, zooka_runtime;
DROP POLICY IF EXISTS agent_export_replay_owner ON public."AgentExportReplay";
CREATE POLICY agent_export_replay_owner ON public."AgentExportReplay"
  FOR ALL TO zooka_app, zooka_runtime
  USING (
    "organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid
    AND "userId" = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid
    AND "userId" = NULLIF(current_setting('app.user_id', true), '')::uuid
  );
