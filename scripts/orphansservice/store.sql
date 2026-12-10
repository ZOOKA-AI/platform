-- Dedicated operator enrollment. No platform identity or email fallback.
CREATE TABLE IF NOT EXISTS public."OrganizationMember" (
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  issuer varchar(160) NOT NULL,
  subject varchar(128) NOT NULL,
  UNIQUE (issuer,subject),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  PRIMARY KEY ("organizationId","userId")
);
CREATE TABLE IF NOT EXISTS public."OrphansAgentSession" (
  id uuid PRIMARY KEY, "organizationId" uuid NOT NULL, "userId" uuid NOT NULL,
  "routeScope" text NOT NULL CHECK ("routeScope" = '/orphansservice'),
  UNIQUE ("routeScope","organizationId","userId",id),
  FOREIGN KEY ("organizationId","userId") REFERENCES public."OrganizationMember" ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS public."OrphansAgentEvent" (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "organizationId" uuid NOT NULL, "userId" uuid NOT NULL, "routeScope" text NOT NULL CHECK ("routeScope" = '/orphansservice'),
  "sessionId" uuid NOT NULL, event json NOT NULL CHECK (json_typeof(event) = 'object' AND octet_length(event::text) <= CASE WHEN event->>'type' = 'source' THEN 524288 ELSE 32768 END),
  FOREIGN KEY ("routeScope","organizationId","userId","sessionId") REFERENCES public."OrphansAgentSession" ("routeScope","organizationId","userId",id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS orphans_event_history ON public."OrphansAgentEvent" ("organizationId","userId","sessionId",sequence DESC);
CREATE TABLE IF NOT EXISTS public."OrphansAgentApproval" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL, "userId" uuid NOT NULL, "routeScope" text NOT NULL CHECK ("routeScope" = '/orphansservice'),
  "sessionId" uuid NOT NULL, tool varchar(128) NOT NULL, input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object' AND octet_length(input::text) <= 65536),
  title varchar(256) NOT NULL, description varchar(4096) NOT NULL, approved boolean,
  FOREIGN KEY ("routeScope","organizationId","userId","sessionId") REFERENCES public."OrphansAgentSession" ("routeScope","organizationId","userId",id) ON DELETE CASCADE
);
-- Upgrade an existing dedicated installation without changing past decisions.
-- Existing approvals without a recorded result remain consumed and unsettled.
ALTER TABLE public."OrphansAgentApproval" ADD COLUMN IF NOT EXISTS settled boolean NOT NULL DEFAULT false;
DO $settlement$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public."OrphansAgentApproval"'::regclass AND conname = 'orphans_approval_settled_state') THEN
    ALTER TABLE public."OrphansAgentApproval" ADD CONSTRAINT orphans_approval_settled_state CHECK (NOT settled OR approved IS TRUE);
  END IF;
END $settlement$;
GRANT USAGE ON SCHEMA public TO zooka_runtime;
DO $policies$
DECLARE relation text; principal text;
  external_identity constant text := 'issuer = current_setting(''app.orphans_issuer'',true) AND subject = current_setting(''app.orphans_subject'',true) AND current_setting(''app.route_scope'',true) = ''/orphansservice''';
  subject constant text := '"userId" = nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid AND "userId" = nullif(current_setting(''app.user_id'',true),'''')::uuid AND current_setting(''app.route_scope'',true) = ''/orphansservice''';
  member constant text := '"routeScope" = ''/orphansservice'' AND "organizationId" = nullif(current_setting(''app.organization_id'',true),'''')::uuid
      AND EXISTS (SELECT 1 FROM public."OrganizationMember" m WHERE m."organizationId" = nullif(current_setting(''app.organization_id'',true),'''')::uuid AND m."userId" = nullif(current_setting(''app.user_id'',true),'''')::uuid)';
BEGIN
  FOREACH relation IN ARRAY ARRAY['OrganizationMember','OrphansAgentSession','OrphansAgentEvent','OrphansAgentApproval'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',relation);
    FOR principal IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','zooka_runtime') LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I',relation,principal);
    END LOOP;
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO zooka_runtime',relation);
    EXECUTE format('DROP POLICY IF EXISTS orphan_account ON public.%I',relation);
    IF relation = 'OrganizationMember' THEN
      EXECUTE format('CREATE POLICY orphan_account ON public.%I FOR SELECT TO zooka_runtime USING (%s)',relation,external_identity);
    ELSE
      EXECUTE format('CREATE POLICY orphan_account ON public.%I TO zooka_runtime USING (%s AND %s) WITH CHECK (%s AND %s)',relation,subject,member,subject,member);
    END IF;
  END LOOP;
END $policies$;
GRANT INSERT (id,"organizationId","userId","routeScope") ON public."OrphansAgentSession" TO zooka_runtime;
GRANT INSERT ("organizationId","userId","routeScope","sessionId",event) ON public."OrphansAgentEvent" TO zooka_runtime;
GRANT INSERT ("organizationId","userId","routeScope","sessionId",tool,input,title,description), UPDATE (approved,settled) ON public."OrphansAgentApproval" TO zooka_runtime;
CREATE OR REPLACE FUNCTION public.orphans_agent_terminal_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.approved IS NULL AND NEW.approved IS NOT NULL AND NOT NEW.settled THEN RETURN NEW; END IF;
  IF OLD.approved IS TRUE AND NOT OLD.settled AND NEW.approved IS TRUE AND NEW.settled THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'approval already terminal';
END $$;
REVOKE ALL ON FUNCTION public.orphans_agent_terminal_decision() FROM PUBLIC;
DROP TRIGGER IF EXISTS orphans_decision_terminal ON public."OrphansAgentApproval";
CREATE TRIGGER orphans_decision_terminal BEFORE UPDATE ON public."OrphansAgentApproval" FOR EACH ROW EXECUTE FUNCTION public.orphans_agent_terminal_decision();

CREATE OR REPLACE VIEW public.chat_sessions WITH (security_invoker=true) AS
  SELECT id,"routeScope" AS route_scope,"organizationId" AS organization_id,"userId" AS user_id
  FROM public."OrphansAgentSession";
CREATE OR REPLACE VIEW public.chat_messages WITH (security_invoker=true) AS
  SELECT sequence,"routeScope" AS route_scope,"organizationId" AS organization_id,"userId" AS user_id,
    "sessionId" AS session_id,event FROM public."OrphansAgentEvent";
REVOKE ALL ON public.chat_sessions, public.chat_messages FROM PUBLIC,zooka_runtime;
DO $views$
DECLARE principal text;
BEGIN
  FOR principal IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
    EXECUTE format('REVOKE ALL ON public.chat_sessions,public.chat_messages FROM %I',principal);
  END LOOP;
END $views$;
GRANT SELECT ON public.chat_sessions, public.chat_messages TO zooka_runtime;
