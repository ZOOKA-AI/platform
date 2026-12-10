-- EU Preview role grants. Schema alignment 370f3f495b885798cee7b4b998d8bfcb46783bff425c7c927a2614d7748e0cf2 is a prerequisite.
-- Target only bylfizytgayoefuyliix. No passwords, data writes, ownership,
-- BYPASSRLS, global default grants, or access to the preserved legacy tables.
-- Apply with the corresponding preauth/service-routing code fixes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
SET LOCAL search_path=pg_catalog,public;
DO $roles$
DECLARE r text;
BEGIN
 IF to_regclass('public.zooka_users') IS NULL OR to_regclass('public."AgentExecution"') IS NULL THEN
  RAISE EXCEPTION 'Expected aligned EU schema absent';
 END IF;
 IF to_regrole('zooka_runtime') IS NULL THEN RAISE EXCEPTION 'Schema alignment/runtime role required first'; END IF;
 FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_service'] LOOP
  IF to_regrole(r) IS NULL THEN
   EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT',r);
  END IF;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR NOT rolcanlogin)) OR
     EXISTS (SELECT 1 FROM pg_auth_members WHERE member=to_regrole(r)) OR
     EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=to_regrole(r)) OR
     has_schema_privilege(r,'public','CREATE') THEN
   RAISE EXCEPTION 'Unsafe role attributes, membership, ownership, or public CREATE: %',r;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',current_database(),r);
 END LOOP;
END $roles$;
GRANT USAGE ON SCHEMA public TO zooka_primary,zooka_service;
GRANT USAGE ON SCHEMA auth TO zooka_primary;


GRANT SELECT ON TABLE public."Affiliate" TO zooka_runtime;

GRANT SELECT ON TABLE public."Affiliate" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentApproval" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentApproval" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentChannel" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentChannel" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDecision" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDecision" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDeployment" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDeployment" TO zooka_primary;

GRANT INSERT, SELECT, UPDATE ON TABLE public."AgentExecution" TO zooka_runtime;

GRANT INSERT, SELECT, UPDATE ON TABLE public."AgentExecution" TO zooka_primary;

GRANT INSERT, SELECT ON TABLE public."AgentExportReplay" TO zooka_runtime;

GRANT INSERT, SELECT ON TABLE public."AgentExportReplay" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentIdentity" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentIdentity" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentLaunchPlan" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentLaunchPlan" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentMessage" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentMessage" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentProject" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentProject" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentSchedule" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentTask" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentTemplateLink" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentTemplateLink" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Base44AgentSession" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Base44AgentSession" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BlogPost" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserEvent" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserEvent" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserEvidence" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserEvidence" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserSession" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserSession" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Chat" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Chat" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Document" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Document" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."GoogleDriveConnection" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."GoogleDriveConnection" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Invitation" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Invitation" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailAddress" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailAddress" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailAttachment" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailAttachment" TO zooka_primary;

GRANT INSERT, SELECT, UPDATE ON TABLE public."MailAudit" TO zooka_runtime;

GRANT INSERT, SELECT, UPDATE ON TABLE public."MailAudit" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailDraft" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailDraft" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailMessage" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailMessage" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MediaJob" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MediaJob" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Message" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Message" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Message_v2" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Message_v2" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."N8nConnection" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."N8nConnection" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."OAuthConnection" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."OAuthConnection" TO zooka_primary;

GRANT SELECT, UPDATE ON TABLE public."Organization" TO zooka_runtime;

GRANT SELECT, UPDATE ON TABLE public."Organization" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."OrganizationMember" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."OrganizationMember" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Project" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."ProjectDocument" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."ProjectDocument" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."ReferralEvent" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."ReferralEvent" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Stream" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Stream" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioAsset" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioAsset" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioProject" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioProject" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioSpendApproval" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioSpendApproval" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Subscription" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Subscription" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Suggestion" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Suggestion" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokConnection" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokConnection" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokPublishEvent" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokPublishEvent" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokPublishJob" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokPublishJob" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokUpload" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokUpload" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."UsageEvent" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."UsageEvent" TO zooka_primary;

GRANT SELECT, UPDATE ON TABLE public."User" TO zooka_runtime;

GRANT SELECT, UPDATE ON TABLE public."User" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Vote" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Vote" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Vote_v2" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Vote_v2" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSecret" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSecret" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSecretSettings" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSecretSettings" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSkill" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSkill" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."agent_memory" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."agent_memory" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."creative_credits" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."creative_credits" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."creative_usage" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."creative_usage" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."integration_connection" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."integration_connection" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."mcp_api_key" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."mcp_api_key" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."publish_post" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."publish_post" TO zooka_primary;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."token_grants" TO zooka_runtime;

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."token_wallets" TO zooka_runtime;

REVOKE DELETE ON TABLE public."AgentExecution" FROM zooka_runtime,zooka_primary;

GRANT EXECUTE ON FUNCTION public."app_tenant_subject"() TO zooka_primary;

GRANT EXECUTE ON FUNCTION public."app_is_member"(uuid) TO zooka_primary;

GRANT EXECUTE ON FUNCTION public."app_is_org_member"(text) TO zooka_primary;

GRANT EXECUTE ON FUNCTION public."app_is_owner"(uuid) TO zooka_primary;

GRANT EXECUTE ON FUNCTION public."GrowthAudit_no_mutation"() TO zooka_primary;

GRANT EXECUTE ON FUNCTION public."match_documents"(uuid, public.vector, integer, double precision) TO zooka_primary;

GRANT USAGE, SELECT ON SEQUENCE public."agent_memory_id_seq" TO zooka_primary,zooka_runtime;

GRANT USAGE, SELECT ON SEQUENCE public."creative_usage_id_seq" TO zooka_primary,zooka_runtime;

GRANT USAGE, SELECT ON SEQUENCE public."token_grants_id_seq" TO zooka_primary,zooka_runtime;

ALTER POLICY "affiliate_reference_read" ON public."Affiliate" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentApproval_tenant_isolation" ON public."AgentApproval" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentChannel_tenant_isolation" ON public."AgentChannel" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentDecision_tenant_isolation" ON public."AgentDecision" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentDeployment_tenant_isolation" ON public."AgentDeployment" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentExecution_tenant_isolation" ON public."AgentExecution" TO "zooka_primary","zooka_runtime";

ALTER POLICY "agent_export_replay_owner" ON public."AgentExportReplay" TO "zooka_app","zooka_primary","zooka_runtime";

ALTER POLICY "AgentIdentity_tenant_isolation" ON public."AgentIdentity" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentLaunchPlan_tenant_isolation" ON public."AgentLaunchPlan" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."AgentMessage" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentProject_tenant_isolation" ON public."AgentProject" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."AgentSchedule" TO "zooka_primary","zooka_runtime";

ALTER POLICY "AgentTask_tenant_isolation" ON public."AgentTask" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."AgentTemplateLink" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."Base44AgentSession" TO "zooka_primary","zooka_runtime";

ALTER POLICY "public_read" ON public."BlogPost" TO "zooka_primary","zooka_runtime";

ALTER POLICY "BrowserEvent_tenant_isolation" ON public."BrowserEvent" TO "zooka_primary","zooka_runtime";

ALTER POLICY "BrowserEvidence_tenant_isolation" ON public."BrowserEvidence" TO "zooka_primary","zooka_runtime";

ALTER POLICY "BrowserSession_tenant_isolation" ON public."BrowserSession" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Chat_member_read" ON public."Chat" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Chat_member_write" ON public."Chat" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."Chat" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Document_member_read" ON public."Document" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Document_member_write" ON public."Document" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."Document" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."GoogleDriveConnection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Invitation_member_read" ON public."Invitation" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Invitation_member_write" ON public."Invitation" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."Invitation" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."MailAddress" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."MailAttachment" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."MailAudit" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."MailDraft" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."MailMessage" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."MediaJob" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation_via_chat" ON public."Message" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Message_v2_member_read" ON public."Message_v2" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Message_v2_member_write" ON public."Message_v2" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation_via_chat" ON public."Message_v2" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."N8nConnection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."OAuthConnection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Organization_member_read" ON public."Organization" TO "zooka_primary","zooka_runtime";

ALTER POLICY "organization_member_read" ON public."Organization" TO "zooka_primary","zooka_runtime";

ALTER POLICY "organization_owner_update" ON public."Organization" TO "zooka_primary","zooka_runtime";

ALTER POLICY "OrganizationMember_self_read" ON public."OrganizationMember" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."OrganizationMember" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."Project" TO "zooka_primary","zooka_runtime";

ALTER POLICY "ProjectDocument_tenant_isolation" ON public."ProjectDocument" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."ReferralEvent" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."RewardLedger" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation_via_chat" ON public."Stream" TO "zooka_primary","zooka_runtime";

ALTER POLICY "StudioAsset_tenant_read" ON public."StudioAsset" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."StudioProject" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."StudioSpendApproval" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Subscription_member_read" ON public."Subscription" TO "zooka_primary","zooka_runtime";

ALTER POLICY "Subscription_member_write" ON public."Subscription" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."Subscription" TO "zooka_primary","zooka_runtime";

ALTER POLICY "user_isolation" ON public."Suggestion" TO "zooka_primary","zooka_runtime";

ALTER POLICY "TikTokConnection_tenant" ON public."TikTokConnection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "TikTokPublishEvent_tenant" ON public."TikTokPublishEvent" TO "zooka_primary","zooka_runtime";

ALTER POLICY "TikTokPublishJob_tenant" ON public."TikTokPublishJob" TO "zooka_primary","zooka_runtime";

ALTER POLICY "TikTokUpload_tenant" ON public."TikTokUpload" TO "zooka_primary","zooka_runtime";

ALTER POLICY "UsageEvent_member_read" ON public."UsageEvent" TO "zooka_primary","zooka_runtime";

ALTER POLICY "UsageEvent_member_write" ON public."UsageEvent" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."UsageEvent" TO "zooka_primary","zooka_runtime";

ALTER POLICY "User_self_read" ON public."User" TO "zooka_primary","zooka_runtime";

ALTER POLICY "User_self_update" ON public."User" TO "zooka_primary","zooka_runtime";

ALTER POLICY "user_self_read" ON public."User" TO "zooka_primary","zooka_runtime";

ALTER POLICY "user_self_update" ON public."User" TO "zooka_primary","zooka_runtime";

ALTER POLICY "user_workspace_read" ON public."User" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation_via_chat" ON public."Vote" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation_via_chat" ON public."Vote_v2" TO "zooka_primary","zooka_runtime";

ALTER POLICY "WorkspaceSecret_tenant_isolation" ON public."WorkspaceSecret" TO "zooka_primary","zooka_runtime";

ALTER POLICY "WorkspaceSecretSettings_tenant_isolation" ON public."WorkspaceSecretSettings" TO "zooka_primary","zooka_runtime";

ALTER POLICY "WorkspaceSkill_tenant_isolation" ON public."WorkspaceSkill" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."agent_memory" TO "zooka_primary","zooka_runtime";

ALTER POLICY "billing_event_member_read" ON public."billing_event" TO "zooka_primary","zooka_runtime";

ALTER POLICY "billing_event_member_write" ON public."billing_event" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."creative_credits" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."creative_usage" TO "zooka_primary","zooka_runtime";

ALTER POLICY "file_member_read" ON public."file" TO "zooka_primary","zooka_runtime";

ALTER POLICY "file_member_write" ON public."file" TO "zooka_primary","zooka_runtime";

ALTER POLICY "integration_audit_member_read" ON public."integration_audit" TO "zooka_primary","zooka_runtime";

ALTER POLICY "integration_audit_member_write" ON public."integration_audit" TO "zooka_primary","zooka_runtime";

ALTER POLICY "integration_connection_member_read" ON public."integration_connection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "integration_connection_member_write" ON public."integration_connection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."integration_connection" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."mcp_api_key" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."publish_post" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."token_grants" TO "zooka_primary","zooka_runtime";

ALTER POLICY "tenant_isolation" ON public."token_wallets" TO "zooka_primary","zooka_runtime";

ALTER POLICY "usage_counter_member_read" ON public."usage_counter" TO "zooka_primary","zooka_runtime";

ALTER POLICY "usage_counter_member_write" ON public."usage_counter" TO "zooka_primary","zooka_runtime";

-- Existing standalone caller: lib/blog/store.ts

GRANT SELECT, INSERT, UPDATE ON TABLE public."BlogPost" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BlogPost' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."BlogPost" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BlogPost' AND policyname='primary_server_insert') THEN CREATE POLICY "primary_server_insert" ON public."BlogPost" FOR INSERT TO "zooka_primary" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BlogPost' AND policyname='primary_server_update') THEN CREATE POLICY "primary_server_update" ON public."BlogPost" FOR UPDATE TO "zooka_primary" USING (true) WITH CHECK (true); END IF; END $roles$;

-- Existing standalone caller: lib/db/projects.ts

GRANT SELECT, INSERT, UPDATE ON TABLE public."Project" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Project' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."Project" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Project' AND policyname='primary_server_insert') THEN CREATE POLICY "primary_server_insert" ON public."Project" FOR INSERT TO "zooka_primary" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Project' AND policyname='primary_server_update') THEN CREATE POLICY "primary_server_update" ON public."Project" FOR UPDATE TO "zooka_primary" USING (true) WITH CHECK (true); END IF; END $roles$;

-- Existing standalone caller: lib/db/token-wallets.ts

GRANT SELECT, INSERT, UPDATE ON TABLE public."token_wallets" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_wallets' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."token_wallets" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_wallets' AND policyname='primary_server_insert') THEN CREATE POLICY "primary_server_insert" ON public."token_wallets" FOR INSERT TO "zooka_primary" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_wallets' AND policyname='primary_server_update') THEN CREATE POLICY "primary_server_update" ON public."token_wallets" FOR UPDATE TO "zooka_primary" USING (true) WITH CHECK (true); END IF; END $roles$;

-- Existing standalone caller: lib/db/token-wallets.ts

GRANT SELECT, INSERT ON TABLE public."token_grants" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_grants' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."token_grants" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_grants' AND policyname='primary_server_insert') THEN CREATE POLICY "primary_server_insert" ON public."token_grants" FOR INSERT TO "zooka_primary" WITH CHECK (true); END IF; END $roles$;

-- Existing standalone caller: lib/saas/credits.ts

GRANT SELECT, INSERT ON TABLE public."CreditLedger" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='CreditLedger' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."CreditLedger" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='CreditLedger' AND policyname='primary_server_insert') THEN CREATE POLICY "primary_server_insert" ON public."CreditLedger" FOR INSERT TO "zooka_primary" WITH CHECK (true); END IF; END $roles$;

-- Existing standalone caller: lib/agents/schedule.ts materialiseDueSchedules

GRANT SELECT, UPDATE ON TABLE public."AgentSchedule" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentSchedule' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."AgentSchedule" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentSchedule' AND policyname='primary_server_update') THEN CREATE POLICY "primary_server_update" ON public."AgentSchedule" FOR UPDATE TO "zooka_primary" USING (true) WITH CHECK (true); END IF; END $roles$;

-- Existing standalone caller: lib/agents/schedule.ts materialiseDueSchedules

GRANT SELECT, INSERT ON TABLE public."AgentTask" TO zooka_primary;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTask' AND policyname='primary_server_select') THEN CREATE POLICY "primary_server_select" ON public."AgentTask" FOR SELECT TO "zooka_primary" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTask' AND policyname='primary_server_insert') THEN CREATE POLICY "primary_server_insert" ON public."AgentTask" FOR INSERT TO "zooka_primary" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Account" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Account' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Account" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Affiliate" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Affiliate' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Affiliate" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentApproval" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentApproval' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentApproval" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentChannel" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentChannel' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentChannel" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentDecision" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentDecision' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentDecision" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentDeployment" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentDeployment' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentDeployment" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentExecution" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentExecution' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentExecution" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentExportReplay" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentExportReplay' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentExportReplay" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentIdentity" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentIdentity' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentIdentity" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentLaunchPlan" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentLaunchPlan' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentLaunchPlan" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentMessage" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentMessage' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentMessage" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentProject" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentProject' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentProject" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentSchedule" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentSchedule' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentSchedule" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentTask" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTask' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentTask" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."AgentTemplateLink" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTemplateLink' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."AgentTemplateLink" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Base44AgentSession" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Base44AgentSession' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Base44AgentSession" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."BlogPost" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BlogPost' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."BlogPost" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."BrowserEvent" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BrowserEvent' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."BrowserEvent" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."BrowserEvidence" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BrowserEvidence' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."BrowserEvidence" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."BrowserSession" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BrowserSession' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."BrowserSession" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Chat" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Chat' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Chat" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."CreditLedger" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='CreditLedger' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."CreditLedger" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Document" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Document' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Document" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."EmailSuppression" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='EmailSuppression' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."EmailSuppression" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='EmailSuppression' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."EmailSuppression" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."EmailVerificationToken" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='EmailVerificationToken' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."EmailVerificationToken" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='EmailVerificationToken' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."EmailVerificationToken" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='EmailVerificationToken' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."EmailVerificationToken" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."GoogleDriveConnection" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GoogleDriveConnection' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."GoogleDriveConnection" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."GrowthAudit" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GrowthAudit' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."GrowthAudit" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GrowthAudit' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."GrowthAudit" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, UPDATE ON TABLE public."GrowthSettings" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GrowthSettings' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."GrowthSettings" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GrowthSettings' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."GrowthSettings" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."GuestUsage" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GuestUsage' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."GuestUsage" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GuestUsage' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."GuestUsage" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GuestUsage' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."GuestUsage" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GuestUsage' AND policyname='service_server_delete') THEN CREATE POLICY "service_server_delete" ON public."GuestUsage" FOR DELETE TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."InternalExecutionBudget" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='InternalExecutionBudget' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."InternalExecutionBudget" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Invitation" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Invitation' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Invitation" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."LaunchTestingClaim" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='LaunchTestingClaim' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."LaunchTestingClaim" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='LaunchTestingClaim' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."LaunchTestingClaim" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."MailAddress" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAddress' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."MailAddress" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAddress' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."MailAddress" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."MailAttachment" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAttachment' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."MailAttachment" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."MailAudit" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAudit' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."MailAudit" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAudit' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."MailAudit" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."MailDraft" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailDraft' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."MailDraft" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailDraft' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."MailDraft" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."MailMessage" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailMessage' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."MailMessage" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailMessage' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."MailMessage" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailMessage' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."MailMessage" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."MediaJob" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MediaJob' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."MediaJob" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Message" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Message' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Message" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Message_v2" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Message_v2' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Message_v2" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."N8nConnection" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='N8nConnection' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."N8nConnection" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."OAuthConnection" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='OAuthConnection' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."OAuthConnection" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."Organization" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Organization' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Organization" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Organization' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."Organization" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."OrganizationMember" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='OrganizationMember' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."OrganizationMember" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='OrganizationMember' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."OrganizationMember" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."PasswordResetToken" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PasswordResetToken' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."PasswordResetToken" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PasswordResetToken' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."PasswordResetToken" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PasswordResetToken' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."PasswordResetToken" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."PhoneOtp" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PhoneOtp' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."PhoneOtp" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PhoneOtp' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."PhoneOtp" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PhoneOtp' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."PhoneOtp" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."PlatformAuditLog" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PlatformAuditLog' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."PlatformAuditLog" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PlatformAuditLog' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."PlatformAuditLog" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."PlatformFlag" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PlatformFlag' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."PlatformFlag" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PlatformFlag' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."PlatformFlag" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PlatformFlag' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."PlatformFlag" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."PlatformRole" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='PlatformRole' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."PlatformRole" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Project" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Project' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Project" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."ProjectDocument" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ProjectDocument' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."ProjectDocument" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."ReferralEvent" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralEvent' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."ReferralEvent" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."ReferralInvite" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralInvite' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."ReferralInvite" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralInvite' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."ReferralInvite" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralInvite' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."ReferralInvite" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."ReferralProfile" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralProfile' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."ReferralProfile" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralProfile' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."ReferralProfile" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."RewardLedger" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='RewardLedger' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."RewardLedger" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='RewardLedger' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."RewardLedger" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='RewardLedger' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."RewardLedger" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."SchedulerRun" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."SchedulerRun" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Session" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Session' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Session" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Stream" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Stream' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Stream" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."StudioAsset" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StudioAsset' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."StudioAsset" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."StudioProject" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StudioProject' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."StudioProject" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."StudioSpendApproval" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StudioSpendApproval' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."StudioSpendApproval" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."Subscription" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Subscription' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Subscription" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Subscription' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."Subscription" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Subscription' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."Subscription" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Suggestion" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Suggestion' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Suggestion" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."SupportConversation" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SupportConversation' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."SupportConversation" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SupportConversation' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."SupportConversation" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SupportConversation' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."SupportConversation" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."SupportMessage" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SupportMessage' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."SupportMessage" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SupportMessage' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."SupportMessage" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SupportMessage' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."SupportMessage" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."TikTokConnection" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokConnection' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."TikTokConnection" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."TikTokPublishEvent" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokPublishEvent' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."TikTokPublishEvent" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."TikTokPublishJob" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokPublishJob' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."TikTokPublishJob" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."TikTokUpload" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokUpload' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."TikTokUpload" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."UsageEvent" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='UsageEvent' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."UsageEvent" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."User" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."User" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."User" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."User" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."VerificationToken" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='VerificationToken' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."VerificationToken" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Vote" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Vote' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Vote" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."Vote_v2" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Vote_v2' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."Vote_v2" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."WebhookEvent" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookEvent' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."WebhookEvent" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookEvent' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."WebhookEvent" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookEvent' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."WebhookEvent" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookEvent' AND policyname='service_server_delete') THEN CREATE POLICY "service_server_delete" ON public."WebhookEvent" FOR DELETE TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."WebhookRateBucket" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookRateBucket' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."WebhookRateBucket" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookRateBucket' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."WebhookRateBucket" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookRateBucket' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."WebhookRateBucket" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WebhookRateBucket' AND policyname='service_server_delete') THEN CREATE POLICY "service_server_delete" ON public."WebhookRateBucket" FOR DELETE TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."WorkspaceSecret" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WorkspaceSecret' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."WorkspaceSecret" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."WorkspaceSecretSettings" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WorkspaceSecretSettings' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."WorkspaceSecretSettings" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."WorkspaceSkill" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WorkspaceSkill' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."WorkspaceSkill" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."_selfhost_migrations" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='_selfhost_migrations' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."_selfhost_migrations" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."agent_memory" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_memory' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."agent_memory" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."billing_event" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='billing_event' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."billing_event" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."creative_credits" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='creative_credits' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."creative_credits" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."creative_usage" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='creative_usage' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."creative_usage" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."file" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='file' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."file" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT ON TABLE public."integration_audit" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_audit' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."integration_audit" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_audit' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."integration_audit" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."integration_connection" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_connection' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."integration_connection" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."integration_provider" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_provider' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."integration_provider" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."lead" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."lead" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, UPDATE ON TABLE public."mcp_api_key" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='mcp_api_key' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."mcp_api_key" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='mcp_api_key' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."mcp_api_key" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."price_snapshot" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='price_snapshot' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."price_snapshot" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."publish_post" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='publish_post' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."publish_post" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."token_grants" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_grants' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."token_grants" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT ON TABLE public."token_wallets" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_wallets' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."token_wallets" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

GRANT SELECT, INSERT, UPDATE ON TABLE public."usage_counter" TO zooka_service;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='usage_counter' AND policyname='service_server_select') THEN CREATE POLICY "service_server_select" ON public."usage_counter" FOR SELECT TO "zooka_service" USING (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='usage_counter' AND policyname='service_server_insert') THEN CREATE POLICY "service_server_insert" ON public."usage_counter" FOR INSERT TO "zooka_service" WITH CHECK (true); END IF; END $roles$;

DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='usage_counter' AND policyname='service_server_update') THEN CREATE POLICY "service_server_update" ON public."usage_counter" FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true); END IF; END $roles$;

GRANT USAGE, SELECT ON SEQUENCE public."integrationaudit_id_seq" TO zooka_service;

DO $roles$
DECLARE r text; t text;
BEGIN
 FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_service','zooka_runtime'] LOOP
  FOREACH t IN ARRAY ARRAY['AgentExecution','PlatformAuditLog','MailAudit','GrowthAudit','CreditLedger','integration_audit'] LOOP
   IF has_table_privilege(r,format('public.%I',t),'DELETE') THEN
    RAISE EXCEPTION 'Unexpected direct audit DELETE on % for %',t,r;
   END IF;
  END LOOP;
 END LOOP;
 IF has_table_privilege('zooka_primary','public."User"','INSERT') OR
    has_any_column_privilege('zooka_primary','public."PasswordResetToken"','SELECT,INSERT,UPDATE,REFERENCES') OR
    has_any_column_privilege('zooka_runtime','public."PasswordResetToken"','SELECT,INSERT,UPDATE,REFERENCES') THEN
  RAISE EXCEPTION 'Primary/runtime bootstrap boundary failed';
 END IF;
END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."agents"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."agents"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."ai_jobs"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."ai_jobs"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."apps"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."apps"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."integrations"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."integrations"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."media"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."media"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."memberships"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."memberships"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."messages"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."messages"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."organizations"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."organizations"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."products"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."products"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."roles"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."roles"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."storage_buckets"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."storage_buckets"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."transactions"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."transactions"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."wallets"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."wallets"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_activity_logs"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_activity_logs"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_ai_content"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_ai_content"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_bookings"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_bookings"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_businesses"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_businesses"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_contacts"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_contacts"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_conversations"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_conversations"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_gifts"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_gifts"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_landmarks"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_landmarks"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_marketplace_products"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_marketplace_products"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_media_files"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_media_files"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_messages"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_messages"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_notifications"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_notifications"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_orders"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_orders"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_payments"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_payments"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_projects"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_projects"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_reviews"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_reviews"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_settings"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_settings"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_social_accounts"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_social_accounts"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_subscriptions"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_subscriptions"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_tasks"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_tasks"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_tickets"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_tickets"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_transactions"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_transactions"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_user_profiles_extended"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_user_profiles_extended"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_users"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_users"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

DO $roles$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['zooka_primary','zooka_runtime','zooka_service'] LOOP IF has_any_column_privilege(r,'public."zooka_wallets"','SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r,'public."zooka_wallets"','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Unexpected direct legacy access: %',r; END IF; END LOOP; END $roles$;

COMMIT;

-- Dedicated scheduler credential, for candidate ebf7fab (lib/agents/scheduler.ts).
-- Safe for either the aligned EU Preview or SG production project, bound by the
-- management connector project_id. No data, credentials, defaults, or existing
-- role/policy definitions are changed. Password provisioning remains separate.
-- DATABASE_URL_PLATFORM must use a direct/session connection on port 5432.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, public;

DO $platform$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['AgentTask','AgentExecution','SchedulerRun'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass(format('public.%I',t)) AND relrowsecurity) THEN
      RAISE EXCEPTION 'Required scheduler table missing or RLS disabled: %',t;
    END IF;
  END LOOP;
  IF to_regrole('zooka_platform') IS NULL THEN
    CREATE ROLE zooka_platform LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zooka_platform' AND
    (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR NOT rolcanlogin)) THEN
    RAISE EXCEPTION 'Refusing unsafe pre-existing zooka_platform attributes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member=to_regrole('zooka_platform')) THEN
    RAISE EXCEPTION 'zooka_platform must not inherit any role';
  END IF;
  IF has_schema_privilege('zooka_platform','public','CREATE') OR EXISTS (
    SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=to_regrole('zooka_platform')
  ) THEN
    RAISE EXCEPTION 'zooka_platform must not own application objects or create objects in public';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO zooka_platform',current_database());
END $platform$;

GRANT USAGE ON SCHEMA public TO zooka_platform;
-- Queue/lease selection only. No agent, account, message, secret, budget, or
-- execution-result columns are granted to this connection.
GRANT SELECT (id,"taskId","organizationId",tool,status,"leaseExpiresAt")
  ON TABLE public."AgentExecution" TO zooka_platform;
GRANT SELECT (id,"organizationId","createdAt",payload,title,instruction,"ownerAgentId",status)
  ON TABLE public."AgentTask" TO zooka_platform;
GRANT SELECT (id), INSERT (status),
  UPDATE (status,"finishedAt","claimedCount","succeededCount","failedCount","skippedCount","reclaimedCount",detail,error)
  ON TABLE public."SchedulerRun" TO zooka_platform;

DO $platform$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentExecution' AND policyname='scheduler_queue_read') THEN
    CREATE POLICY scheduler_queue_read ON public."AgentExecution" FOR SELECT TO zooka_platform USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTask' AND policyname='scheduler_queue_read') THEN
    CREATE POLICY scheduler_queue_read ON public."AgentTask" FOR SELECT TO zooka_platform USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='scheduler_run_read') THEN
    CREATE POLICY scheduler_run_read ON public."SchedulerRun" FOR SELECT TO zooka_platform USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='scheduler_run_insert') THEN
    CREATE POLICY scheduler_run_insert ON public."SchedulerRun" FOR INSERT TO zooka_platform WITH CHECK (status='running');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='SchedulerRun' AND policyname='scheduler_run_update') THEN
    CREATE POLICY scheduler_run_update ON public."SchedulerRun" FOR UPDATE TO zooka_platform USING (true) WITH CHECK (status IN ('finished','idle','failed'));
  END IF;
END $platform$;

DO $platform$
DECLARE t text; p text;
BEGIN
  FOREACH t IN ARRAY ARRAY['User','Account','PasswordResetToken','Chat','Message_v2','WorkspaceSecret','InternalExecutionBudget','AgentIdentity'] LOOP
    IF to_regclass(format('public.%I',t)) IS NOT NULL AND has_any_column_privilege('zooka_platform',format('public.%I',t),'SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'Platform role has unexpected access to %',t;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['AgentTask','AgentExecution','SchedulerRun'] LOOP
    FOREACH p IN ARRAY ARRAY['DELETE','TRUNCATE','TRIGGER','REFERENCES'] LOOP
      IF has_table_privilege('zooka_platform',format('public.%I',t),p) THEN
        RAISE EXCEPTION 'Platform role has unexpected % privilege on %',p,t;
      END IF;
    END LOOP;
  END LOOP;
  IF has_column_privilege('zooka_platform','public."AgentExecution"','resultSummary','SELECT') OR
     has_column_privilege('zooka_platform','public."AgentExecution"','id','UPDATE') OR
     has_column_privilege('zooka_platform','public."AgentTask"','id','INSERT') THEN
    RAISE EXCEPTION 'Platform queue scope exceeds the scheduler queries';
  END IF;
END $platform$;
COMMIT;

