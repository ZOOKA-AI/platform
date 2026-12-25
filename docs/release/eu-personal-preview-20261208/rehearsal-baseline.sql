-- LOCAL REHEARSAL ONLY. Generated from catalog-slice.json; never execute on an existing database.

CREATE SCHEMA auth; CREATE SCHEMA extensions;

CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE ROLE zooka_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;

CREATE ROLE zooka_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;

CREATE ROLE zooka_primary LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;

CREATE ROLE zooka_service LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;

CREATE ROLE zooka_platform LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, zooka_app, zooka_runtime, zooka_primary, zooka_service, zooka_platform;

GRANT USAGE ON SCHEMA auth TO zooka_app, zooka_runtime, zooka_primary;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;

CREATE FUNCTION extensions.gen_random_uuid() RETURNS uuid LANGUAGE sql VOLATILE AS $$ SELECT pg_catalog.gen_random_uuid() $$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE public."AgentApproval" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "taskId" uuid,
  "requestedBy" uuid,
  "reason" text NOT NULL,
  "status" character varying(24) DEFAULT 'pending'::character varying NOT NULL,
  "decidedBy" character varying(64),
  "decidedAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL
);

CREATE TABLE public."AgentDecision" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "agentId" uuid,
  "title" character varying(200) NOT NULL,
  "body" text NOT NULL,
  "state" character varying(24) DEFAULT 'PROPOSED'::character varying NOT NULL,
  "taskId" uuid,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL,
  "approvalId" uuid
);

CREATE TABLE public."AgentExecution" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "taskId" uuid NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL,
  "agentId" uuid,
  "tool" character varying(64) NOT NULL,
  "attempt" integer DEFAULT 1 NOT NULL,
  "status" character varying(24) DEFAULT 'running'::character varying NOT NULL,
  "startedAt" timestamp without time zone DEFAULT now() NOT NULL,
  "finishedAt" timestamp without time zone,
  "durationMs" integer,
  "resultSummary" text,
  "evidenceRef" character varying(512),
  "error" text,
  "leaseExpiresAt" timestamp without time zone,
  "heartbeatAt" timestamp without time zone,
  "idempotencyKey" character varying(128),
  "recoveredFrom" uuid
);

CREATE TABLE public."AgentIdentity" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "slug" character varying(64) NOT NULL,
  "displayName" character varying(120) NOT NULL,
  "role" character varying(64) NOT NULL,
  "keyHash" character varying(64) NOT NULL,
  "scopes" json DEFAULT '[]'::json NOT NULL,
  "environment" character varying(24) DEFAULT 'production'::character varying NOT NULL,
  "status" character varying(24) DEFAULT 'active'::character varying NOT NULL,
  "lastSeenAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL,
  "modelProvider" character varying(32),
  "modelId" character varying(80),
  "allowedTools" json,
  "instructions" text,
  "projectId" uuid,
  "updateWithoutApproval" boolean DEFAULT true NOT NULL,
  "deleteWithoutApproval" boolean DEFAULT false NOT NULL,
  "sendMessagesWithoutApproval" boolean DEFAULT false NOT NULL
);

CREATE TABLE public."AgentProject" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "name" character varying(200) NOT NULL,
  "summary" text,
  "status" character varying(24) DEFAULT 'active'::character varying NOT NULL,
  "brief" jsonb,
  "siteProjectId" uuid,
  "createdBy" character varying(64) DEFAULT 'owner'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."AgentSchedule" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "agentId" uuid,
  "title" character varying(200) NOT NULL,
  "instruction" text NOT NULL,
  "tool" character varying(64) DEFAULT 'github_repo_inspect'::character varying NOT NULL,
  "cronExpression" character varying(64) NOT NULL,
  "timezone" character varying(64) DEFAULT 'Asia/Dubai'::character varying NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "missedRunPolicy" character varying(16) DEFAULT 'skip'::character varying NOT NULL,
  "nextRunAt" timestamp with time zone,
  "lastRunAt" timestamp with time zone,
  "createdBy" character varying(64) DEFAULT 'owner'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
  "projectId" uuid
);

CREATE TABLE public."AgentTask" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "title" character varying(200) NOT NULL,
  "instruction" text NOT NULL,
  "ownerAgentId" uuid,
  "priority" character varying(16) DEFAULT 'normal'::character varying NOT NULL,
  "dependencies" json DEFAULT '[]'::json NOT NULL,
  "environment" character varying(24) DEFAULT 'production'::character varying NOT NULL,
  "status" character varying(24) DEFAULT 'pending'::character varying NOT NULL,
  "evidence" text,
  "approvalRequired" boolean DEFAULT false NOT NULL,
  "rollbackPlan" text,
  "claimedAt" timestamp without time zone,
  "reportedAt" timestamp without time zone,
  "createdBy" character varying(64) DEFAULT 'owner'::character varying NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL,
  "scheduleId" uuid,
  "scheduledFor" timestamp with time zone,
  "payload" json,
  "projectId" uuid
);

CREATE TABLE public."BrowserEvent" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "sessionId" uuid NOT NULL,
  "seq" integer NOT NULL,
  "kind" character varying(32) NOT NULL,
  "actor" character varying(16) DEFAULT 'agent'::character varying NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."BrowserEvidence" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "sessionId" uuid NOT NULL,
  "label" character varying(120) NOT NULL,
  "url" text,
  "title" text,
  "path" text NOT NULL,
  "bytes" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."BrowserSession" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "projectId" uuid,
  "taskId" uuid,
  "ownerId" character varying(64) NOT NULL,
  "status" character varying(24) DEFAULT 'created'::character varying NOT NULL,
  "startUrl" text,
  "currentUrl" text,
  "currentTitle" text,
  "controlHolder" character varying(16) DEFAULT 'agent'::character varying NOT NULL,
  "lastError" text,
  "stepCount" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "startedAt" timestamp with time zone,
  "lastSeenAt" timestamp with time zone,
  "expiresAt" timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
  "endedAt" timestamp with time zone,
  "pendingApprovalId" uuid
);

CREATE TABLE public."Organization" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "slug" character varying(64),
  "ownerId" uuid,
  "plan" character varying(32) DEFAULT 'free'::character varying NOT NULL,
  "deletedAt" timestamp without time zone
);

CREATE TABLE public."OrganizationMember" (
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "role" character varying DEFAULT 'member'::character varying NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Project" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "createdBy" uuid,
  "name" text NOT NULL,
  "subdomain" character varying(63) NOT NULL,
  "customDomain" character varying(253),
  "status" character varying(16) DEFAULT 'CREATING'::character varying NOT NULL,
  "templateId" text,
  "templateConfig" json,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."SchedulerRun" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "startedAt" timestamp without time zone DEFAULT now() NOT NULL,
  "finishedAt" timestamp without time zone,
  "status" character varying(24) DEFAULT 'running'::character varying NOT NULL,
  "claimedCount" integer DEFAULT 0 NOT NULL,
  "succeededCount" integer DEFAULT 0 NOT NULL,
  "failedCount" integer DEFAULT 0 NOT NULL,
  "skippedCount" integer DEFAULT 0 NOT NULL,
  "reclaimedCount" integer DEFAULT 0 NOT NULL,
  "detail" json,
  "error" text
);

CREATE TABLE public."User" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "email" character varying(64) NOT NULL,
  "password" character varying(64),
  "name" character varying(255),
  "emailVerified" timestamp without time zone,
  "image" text,
  "emailVerifiedAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now(),
  "signupSource" character varying(64),
  "signupMedium" character varying(64),
  "signupCampaign" character varying(64),
  "signupReferrer" character varying(190)
);

CREATE TABLE public."WorkspaceSecret" (
  "id" uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "name" character varying(64) NOT NULL,
  "encryptedValue" text NOT NULL,
  "createdBy" uuid,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
  "lastUsedAt" timestamp with time zone
);

CREATE TABLE public."zooka_users" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "email" character varying(255) NOT NULL,
  "full_name" character varying(255) NOT NULL,
  "phone" character varying(50),
  "avatar_url" text,
  "role" character varying(50) DEFAULT 'user'::character varying,
  "is_verified" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_wallets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency" character varying(10) NOT NULL,
  "balance" numeric(15,2) DEFAULT 0,
  "is_primary" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now()
);

ALTER TABLE public."AgentApproval" ADD CONSTRAINT "AgentApproval_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentDecision" ADD CONSTRAINT "AgentDecision_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_status_check" CHECK (((status)::text = ANY (ARRAY[('running'::character varying)::text, ('succeeded'::character varying)::text, ('failed'::character varying)::text, ('timed_out'::character varying)::text, ('cancelled'::character varying)::text, ('rejected'::character varying)::text])));

ALTER TABLE public."AgentIdentity" ADD CONSTRAINT "AgentIdentity_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentIdentity" ADD CONSTRAINT "AgentIdentity_slug_key" UNIQUE (slug);

ALTER TABLE public."AgentProject" ADD CONSTRAINT "AgentProject_id_organizationId_key" UNIQUE (id, "organizationId");

ALTER TABLE public."AgentProject" ADD CONSTRAINT "AgentProject_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentSchedule" ADD CONSTRAINT "AgentSchedule_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentTask" ADD CONSTRAINT "AgentTask_pkey" PRIMARY KEY (id);

ALTER TABLE public."BrowserEvent" ADD CONSTRAINT "BrowserEvent_actor_check" CHECK (((actor)::text = ANY (ARRAY[('agent'::character varying)::text, ('human'::character varying)::text, ('system'::character varying)::text])));

ALTER TABLE public."BrowserEvent" ADD CONSTRAINT "BrowserEvent_pkey" PRIMARY KEY (id);

ALTER TABLE public."BrowserEvidence" ADD CONSTRAINT "BrowserEvidence_pkey" PRIMARY KEY (id);

ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_control_check" CHECK ((("controlHolder")::text = ANY (ARRAY[('agent'::character varying)::text, ('human'::character varying)::text])));

ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_pkey" PRIMARY KEY (id);

ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_status_check" CHECK (((status)::text = ANY (ARRAY[('created'::character varying)::text, ('starting'::character varying)::text, ('ready'::character varying)::text, ('running'::character varying)::text, ('paused'::character varying)::text, ('taken_over'::character varying)::text, ('stopping'::character varying)::text, ('stopped'::character varying)::text, ('expired'::character varying)::text, ('failed'::character varying)::text])));

ALTER TABLE public."Organization" ADD CONSTRAINT "Organization_pkey" PRIMARY KEY (id);

ALTER TABLE public."OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_userId_pk" PRIMARY KEY ("organizationId", "userId");

ALTER TABLE public."Project" ADD CONSTRAINT "Project_pkey" PRIMARY KEY (id);

ALTER TABLE public."Project" ADD CONSTRAINT "Project_subdomain_unique" UNIQUE (subdomain);

ALTER TABLE public."SchedulerRun" ADD CONSTRAINT "SchedulerRun_pkey" PRIMARY KEY (id);

ALTER TABLE public."User" ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);

ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_organizationId_name_key" UNIQUE ("organizationId", name);

ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_users" ADD CONSTRAINT "zooka_users_email_key" UNIQUE (email);

ALTER TABLE public."zooka_users" ADD CONSTRAINT "zooka_users_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_wallets" ADD CONSTRAINT "zooka_wallets_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentApproval" ADD CONSTRAINT "AgentApproval_requestedBy_AgentIdentity_id_fk" FOREIGN KEY ("requestedBy") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentApproval" ADD CONSTRAINT "AgentApproval_taskId_AgentTask_id_fk" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE CASCADE;

ALTER TABLE public."AgentDecision" ADD CONSTRAINT "AgentDecision_agentId_AgentIdentity_id_fk" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentDecision" ADD CONSTRAINT "AgentDecision_taskId_AgentTask_id_fk" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE CASCADE;

ALTER TABLE public."AgentIdentity" ADD CONSTRAINT "AgentIdentity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentProject" ADD CONSTRAINT "AgentProject_siteProjectId_fkey" FOREIGN KEY ("siteProjectId") REFERENCES "Project"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentSchedule" ADD CONSTRAINT "AgentSchedule_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentSchedule" ADD CONSTRAINT "AgentSchedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentTask" ADD CONSTRAINT "AgentTask_ownerAgentId_AgentIdentity_id_fk" FOREIGN KEY ("ownerAgentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentTask" ADD CONSTRAINT "AgentTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE SET NULL;

ALTER TABLE public."BrowserEvent" ADD CONSTRAINT "BrowserEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "BrowserSession"(id) ON DELETE CASCADE;

ALTER TABLE public."BrowserEvidence" ADD CONSTRAINT "BrowserEvidence_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "BrowserSession"(id) ON DELETE CASCADE;

ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_project_tenant_fkey" FOREIGN KEY ("projectId", "organizationId") REFERENCES "AgentProject"(id, "organizationId") ON DELETE CASCADE;

ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE SET NULL;

ALTER TABLE public."Organization" ADD CONSTRAINT "Organization_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"(id) ON DELETE SET NULL;

ALTER TABLE public."OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;

ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"(id) ON DELETE SET NULL;

ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

CREATE INDEX "AgentApproval_organizationId_idx" ON public."AgentApproval" USING btree ("organizationId");

CREATE INDEX "AgentApproval_status_idx" ON public."AgentApproval" USING btree (status);

CREATE UNIQUE INDEX "AgentDecision_approvalId_key" ON public."AgentDecision" USING btree ("approvalId") WHERE ("approvalId" IS NOT NULL);

CREATE INDEX "AgentDecision_organizationId_idx" ON public."AgentDecision" USING btree ("organizationId");

CREATE INDEX "AgentDecision_state_idx" ON public."AgentDecision" USING btree (state);

CREATE UNIQUE INDEX "AgentExecution_idempotencyKey_key" ON public."AgentExecution" USING btree ("idempotencyKey") WHERE ("idempotencyKey" IS NOT NULL);

CREATE UNIQUE INDEX "AgentExecution_one_running_per_task" ON public."AgentExecution" USING btree ("taskId") WHERE ((status)::text = 'running'::text);

CREATE INDEX "AgentExecution_org_status_idx" ON public."AgentExecution" USING btree ("organizationId", status);

CREATE INDEX "AgentExecution_organizationId_idx" ON public."AgentExecution" USING btree ("organizationId");

CREATE INDEX "AgentExecution_taskId_idx" ON public."AgentExecution" USING btree ("taskId");

CREATE INDEX "AgentIdentity_keyHash_idx" ON public."AgentIdentity" USING btree ("keyHash");

CREATE INDEX "AgentIdentity_organizationId_idx" ON public."AgentIdentity" USING btree ("organizationId");

CREATE INDEX "AgentIdentity_projectId_idx" ON public."AgentIdentity" USING btree ("projectId");

CREATE INDEX "AgentProject_organizationId_idx" ON public."AgentProject" USING btree ("organizationId");

CREATE UNIQUE INDEX "AgentProject_organizationId_name_key" ON public."AgentProject" USING btree ("organizationId", name);

CREATE INDEX "AgentProject_siteProjectId_idx" ON public."AgentProject" USING btree ("siteProjectId");

CREATE INDEX "AgentSchedule_due_idx" ON public."AgentSchedule" USING btree ("nextRunAt") WHERE enabled;

CREATE INDEX "AgentSchedule_org_next_idx" ON public."AgentSchedule" USING btree ("organizationId", "nextRunAt");

CREATE INDEX "AgentSchedule_projectId_idx" ON public."AgentSchedule" USING btree ("projectId");

CREATE INDEX "AgentTask_organizationId_createdAt_idx" ON public."AgentTask" USING btree ("organizationId", "createdAt" DESC, id DESC);

CREATE INDEX "AgentTask_organizationId_idx" ON public."AgentTask" USING btree ("organizationId");

CREATE INDEX "AgentTask_organizationId_status_idx" ON public."AgentTask" USING btree ("organizationId", status);

CREATE INDEX "AgentTask_ownerAgentId_idx" ON public."AgentTask" USING btree ("ownerAgentId");

CREATE INDEX "AgentTask_projectId_idx" ON public."AgentTask" USING btree ("projectId");

CREATE UNIQUE INDEX "AgentTask_schedule_slot_key" ON public."AgentTask" USING btree ("scheduleId", "scheduledFor");

CREATE INDEX "AgentTask_status_idx" ON public."AgentTask" USING btree (status);

CREATE INDEX "BrowserEvent_org_created_idx" ON public."BrowserEvent" USING btree ("organizationId", "createdAt");

CREATE UNIQUE INDEX "BrowserEvent_session_seq_key" ON public."BrowserEvent" USING btree ("sessionId", seq);

CREATE INDEX "BrowserEvidence_session_created_idx" ON public."BrowserEvidence" USING btree ("sessionId", "createdAt");

CREATE INDEX "BrowserSession_org_status_idx" ON public."BrowserSession" USING btree ("organizationId", status, "createdAt");

CREATE UNIQUE INDEX "Organization_slug_unique" ON public."Organization" USING btree (slug) WHERE (slug IS NOT NULL);

CREATE INDEX "OrganizationMember_userId_idx" ON public."OrganizationMember" USING btree ("userId");

CREATE INDEX "Project_organizationId_idx" ON public."Project" USING btree ("organizationId");

CREATE INDEX "SchedulerRun_startedAt_idx" ON public."SchedulerRun" USING btree ("startedAt");

CREATE UNIQUE INDEX "User_email_lower_key" ON public."User" USING btree (lower((email)::text));

CREATE OR REPLACE FUNCTION public.app_tenant_subject()
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub',
    nullif(current_setting('request.jwt.claim.sub', true), '')
  )
$function$;

REVOKE ALL ON FUNCTION public.app_tenant_subject() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.app_tenant_subject() TO service_role, zooka_app, zooka_runtime, zooka_primary;

CREATE OR REPLACE FUNCTION public.app_is_member(ws uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from "OrganizationMember" m
    where m."organizationId" = ws and m."userId" = auth.uid()
  );
$function$;

REVOKE ALL ON FUNCTION public.app_is_member(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.app_is_member(uuid) TO service_role, zooka_app, zooka_runtime, zooka_primary;

CREATE OR REPLACE FUNCTION public.app_is_org_member(org text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case
    when org is null or org = '' then false
    when public.app_tenant_subject() is null then true
    else exists (
      select 1
      from public."OrganizationMember" m
      where m."organizationId"::text = org
        and m."userId"::text = public.app_tenant_subject()
    )
  end
$function$;

REVOKE ALL ON FUNCTION public.app_is_org_member(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.app_is_org_member(text) TO service_role, zooka_app, zooka_runtime, zooka_primary;

REVOKE ALL ON TABLE public."AgentApproval" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentApproval" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentApproval" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentDecision" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentDecision" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentDecision" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentExecution" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentExecution" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentIdentity" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentIdentity" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentIdentity" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentProject" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentProject" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentSchedule" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentSchedule" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentTask" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."AgentTask" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentTask" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BrowserEvent" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."BrowserEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BrowserEvidence" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."BrowserEvidence" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BrowserSession" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."BrowserSession" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Organization" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."Organization" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."OrganizationMember" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."OrganizationMember" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Project" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."Project" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."SchedulerRun" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."SchedulerRun" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."User" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."WorkspaceSecret" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."WorkspaceSecret" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."zooka_users" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."zooka_users" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."zooka_wallets" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."zooka_wallets" ENABLE ROW LEVEL SECURITY;

GRANT DELETE ON TABLE public."AgentApproval" TO "postgres";

GRANT INSERT ON TABLE public."AgentApproval" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentApproval" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentApproval" TO "postgres";

GRANT SELECT ON TABLE public."AgentApproval" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentApproval" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentApproval" TO "postgres";

GRANT UPDATE ON TABLE public."AgentApproval" TO "postgres";

GRANT DELETE ON TABLE public."AgentApproval" TO "service_role";

GRANT INSERT ON TABLE public."AgentApproval" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentApproval" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentApproval" TO "service_role";

GRANT SELECT ON TABLE public."AgentApproval" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentApproval" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentApproval" TO "service_role";

GRANT UPDATE ON TABLE public."AgentApproval" TO "service_role";

GRANT DELETE ON TABLE public."AgentApproval" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentApproval" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentApproval" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentApproval" TO "zooka_runtime";

GRANT DELETE ON TABLE public."AgentApproval" TO "zooka_app";

GRANT INSERT ON TABLE public."AgentApproval" TO "zooka_app";

GRANT SELECT ON TABLE public."AgentApproval" TO "zooka_app";

GRANT UPDATE ON TABLE public."AgentApproval" TO "zooka_app";

GRANT DELETE ON TABLE public."AgentApproval" TO "zooka_primary";

GRANT INSERT ON TABLE public."AgentApproval" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentApproval" TO "zooka_primary";

GRANT UPDATE ON TABLE public."AgentApproval" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentApproval" TO "zooka_service";

GRANT DELETE ON TABLE public."AgentDecision" TO "postgres";

GRANT INSERT ON TABLE public."AgentDecision" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentDecision" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentDecision" TO "postgres";

GRANT SELECT ON TABLE public."AgentDecision" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentDecision" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentDecision" TO "postgres";

GRANT UPDATE ON TABLE public."AgentDecision" TO "postgres";

GRANT DELETE ON TABLE public."AgentDecision" TO "service_role";

GRANT INSERT ON TABLE public."AgentDecision" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentDecision" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentDecision" TO "service_role";

GRANT SELECT ON TABLE public."AgentDecision" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentDecision" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentDecision" TO "service_role";

GRANT UPDATE ON TABLE public."AgentDecision" TO "service_role";

GRANT DELETE ON TABLE public."AgentDecision" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentDecision" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentDecision" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentDecision" TO "zooka_runtime";

GRANT DELETE ON TABLE public."AgentDecision" TO "zooka_app";

GRANT INSERT ON TABLE public."AgentDecision" TO "zooka_app";

GRANT SELECT ON TABLE public."AgentDecision" TO "zooka_app";

GRANT UPDATE ON TABLE public."AgentDecision" TO "zooka_app";

GRANT DELETE ON TABLE public."AgentDecision" TO "zooka_primary";

GRANT INSERT ON TABLE public."AgentDecision" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentDecision" TO "zooka_primary";

GRANT UPDATE ON TABLE public."AgentDecision" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentDecision" TO "zooka_service";

GRANT DELETE ON TABLE public."AgentExecution" TO "postgres";

GRANT INSERT ON TABLE public."AgentExecution" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentExecution" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentExecution" TO "postgres";

GRANT SELECT ON TABLE public."AgentExecution" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentExecution" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentExecution" TO "postgres";

GRANT UPDATE ON TABLE public."AgentExecution" TO "postgres";

GRANT DELETE ON TABLE public."AgentExecution" TO "service_role";

GRANT INSERT ON TABLE public."AgentExecution" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentExecution" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentExecution" TO "service_role";

GRANT SELECT ON TABLE public."AgentExecution" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentExecution" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentExecution" TO "service_role";

GRANT UPDATE ON TABLE public."AgentExecution" TO "service_role";

GRANT INSERT ON TABLE public."AgentExecution" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentExecution" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentExecution" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentExecution" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentExecution" TO "zooka_primary";

GRANT UPDATE ON TABLE public."AgentExecution" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentExecution" TO "zooka_service";

GRANT DELETE ON TABLE public."AgentIdentity" TO "postgres";

GRANT INSERT ON TABLE public."AgentIdentity" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentIdentity" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentIdentity" TO "postgres";

GRANT SELECT ON TABLE public."AgentIdentity" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentIdentity" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentIdentity" TO "postgres";

GRANT UPDATE ON TABLE public."AgentIdentity" TO "postgres";

GRANT DELETE ON TABLE public."AgentIdentity" TO "service_role";

GRANT INSERT ON TABLE public."AgentIdentity" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentIdentity" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentIdentity" TO "service_role";

GRANT SELECT ON TABLE public."AgentIdentity" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentIdentity" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentIdentity" TO "service_role";

GRANT UPDATE ON TABLE public."AgentIdentity" TO "service_role";

GRANT DELETE ON TABLE public."AgentIdentity" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentIdentity" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentIdentity" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentIdentity" TO "zooka_runtime";

GRANT DELETE ON TABLE public."AgentIdentity" TO "zooka_app";

GRANT INSERT ON TABLE public."AgentIdentity" TO "zooka_app";

GRANT SELECT ON TABLE public."AgentIdentity" TO "zooka_app";

GRANT UPDATE ON TABLE public."AgentIdentity" TO "zooka_app";

GRANT DELETE ON TABLE public."AgentIdentity" TO "zooka_primary";

GRANT INSERT ON TABLE public."AgentIdentity" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentIdentity" TO "zooka_primary";

GRANT UPDATE ON TABLE public."AgentIdentity" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentIdentity" TO "zooka_service";

GRANT DELETE ON TABLE public."AgentProject" TO "postgres";

GRANT INSERT ON TABLE public."AgentProject" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentProject" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentProject" TO "postgres";

GRANT SELECT ON TABLE public."AgentProject" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentProject" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentProject" TO "postgres";

GRANT UPDATE ON TABLE public."AgentProject" TO "postgres";

GRANT DELETE ON TABLE public."AgentProject" TO "service_role";

GRANT INSERT ON TABLE public."AgentProject" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentProject" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentProject" TO "service_role";

GRANT SELECT ON TABLE public."AgentProject" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentProject" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentProject" TO "service_role";

GRANT UPDATE ON TABLE public."AgentProject" TO "service_role";

GRANT DELETE ON TABLE public."AgentProject" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentProject" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentProject" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentProject" TO "zooka_runtime";

GRANT DELETE ON TABLE public."AgentProject" TO "zooka_primary";

GRANT INSERT ON TABLE public."AgentProject" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentProject" TO "zooka_primary";

GRANT UPDATE ON TABLE public."AgentProject" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentProject" TO "zooka_service";

GRANT DELETE ON TABLE public."AgentSchedule" TO "postgres";

GRANT INSERT ON TABLE public."AgentSchedule" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentSchedule" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentSchedule" TO "postgres";

GRANT SELECT ON TABLE public."AgentSchedule" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentSchedule" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentSchedule" TO "postgres";

GRANT UPDATE ON TABLE public."AgentSchedule" TO "postgres";

GRANT DELETE ON TABLE public."AgentSchedule" TO "service_role";

GRANT INSERT ON TABLE public."AgentSchedule" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentSchedule" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentSchedule" TO "service_role";

GRANT SELECT ON TABLE public."AgentSchedule" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentSchedule" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentSchedule" TO "service_role";

GRANT UPDATE ON TABLE public."AgentSchedule" TO "service_role";

GRANT DELETE ON TABLE public."AgentSchedule" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentSchedule" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentSchedule" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentSchedule" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentSchedule" TO "zooka_primary";

GRANT UPDATE ON TABLE public."AgentSchedule" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentSchedule" TO "zooka_service";

GRANT DELETE ON TABLE public."AgentTask" TO "postgres";

GRANT INSERT ON TABLE public."AgentTask" TO "postgres";

GRANT MAINTAIN ON TABLE public."AgentTask" TO "postgres";

GRANT REFERENCES ON TABLE public."AgentTask" TO "postgres";

GRANT SELECT ON TABLE public."AgentTask" TO "postgres";

GRANT TRIGGER ON TABLE public."AgentTask" TO "postgres";

GRANT TRUNCATE ON TABLE public."AgentTask" TO "postgres";

GRANT UPDATE ON TABLE public."AgentTask" TO "postgres";

GRANT DELETE ON TABLE public."AgentTask" TO "service_role";

GRANT INSERT ON TABLE public."AgentTask" TO "service_role";

GRANT MAINTAIN ON TABLE public."AgentTask" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentTask" TO "service_role";

GRANT SELECT ON TABLE public."AgentTask" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentTask" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentTask" TO "service_role";

GRANT UPDATE ON TABLE public."AgentTask" TO "service_role";

GRANT DELETE ON TABLE public."AgentTask" TO "zooka_runtime";

GRANT INSERT ON TABLE public."AgentTask" TO "zooka_runtime";

GRANT SELECT ON TABLE public."AgentTask" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."AgentTask" TO "zooka_runtime";

GRANT DELETE ON TABLE public."AgentTask" TO "zooka_app";

GRANT INSERT ON TABLE public."AgentTask" TO "zooka_app";

GRANT SELECT ON TABLE public."AgentTask" TO "zooka_app";

GRANT UPDATE ON TABLE public."AgentTask" TO "zooka_app";

GRANT INSERT ON TABLE public."AgentTask" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentTask" TO "zooka_primary";

GRANT SELECT ON TABLE public."AgentTask" TO "zooka_service";

GRANT DELETE ON TABLE public."BrowserEvent" TO "postgres";

GRANT INSERT ON TABLE public."BrowserEvent" TO "postgres";

GRANT MAINTAIN ON TABLE public."BrowserEvent" TO "postgres";

GRANT REFERENCES ON TABLE public."BrowserEvent" TO "postgres";

GRANT SELECT ON TABLE public."BrowserEvent" TO "postgres";

GRANT TRIGGER ON TABLE public."BrowserEvent" TO "postgres";

GRANT TRUNCATE ON TABLE public."BrowserEvent" TO "postgres";

GRANT UPDATE ON TABLE public."BrowserEvent" TO "postgres";

GRANT DELETE ON TABLE public."BrowserEvent" TO "service_role";

GRANT INSERT ON TABLE public."BrowserEvent" TO "service_role";

GRANT MAINTAIN ON TABLE public."BrowserEvent" TO "service_role";

GRANT REFERENCES ON TABLE public."BrowserEvent" TO "service_role";

GRANT SELECT ON TABLE public."BrowserEvent" TO "service_role";

GRANT TRIGGER ON TABLE public."BrowserEvent" TO "service_role";

GRANT TRUNCATE ON TABLE public."BrowserEvent" TO "service_role";

GRANT UPDATE ON TABLE public."BrowserEvent" TO "service_role";

GRANT DELETE ON TABLE public."BrowserEvent" TO "zooka_runtime";

GRANT INSERT ON TABLE public."BrowserEvent" TO "zooka_runtime";

GRANT SELECT ON TABLE public."BrowserEvent" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."BrowserEvent" TO "zooka_runtime";

GRANT DELETE ON TABLE public."BrowserEvent" TO "zooka_primary";

GRANT INSERT ON TABLE public."BrowserEvent" TO "zooka_primary";

GRANT SELECT ON TABLE public."BrowserEvent" TO "zooka_primary";

GRANT UPDATE ON TABLE public."BrowserEvent" TO "zooka_primary";

GRANT SELECT ON TABLE public."BrowserEvent" TO "zooka_service";

GRANT DELETE ON TABLE public."BrowserEvidence" TO "postgres";

GRANT INSERT ON TABLE public."BrowserEvidence" TO "postgres";

GRANT MAINTAIN ON TABLE public."BrowserEvidence" TO "postgres";

GRANT REFERENCES ON TABLE public."BrowserEvidence" TO "postgres";

GRANT SELECT ON TABLE public."BrowserEvidence" TO "postgres";

GRANT TRIGGER ON TABLE public."BrowserEvidence" TO "postgres";

GRANT TRUNCATE ON TABLE public."BrowserEvidence" TO "postgres";

GRANT UPDATE ON TABLE public."BrowserEvidence" TO "postgres";

GRANT DELETE ON TABLE public."BrowserEvidence" TO "service_role";

GRANT INSERT ON TABLE public."BrowserEvidence" TO "service_role";

GRANT MAINTAIN ON TABLE public."BrowserEvidence" TO "service_role";

GRANT REFERENCES ON TABLE public."BrowserEvidence" TO "service_role";

GRANT SELECT ON TABLE public."BrowserEvidence" TO "service_role";

GRANT TRIGGER ON TABLE public."BrowserEvidence" TO "service_role";

GRANT TRUNCATE ON TABLE public."BrowserEvidence" TO "service_role";

GRANT UPDATE ON TABLE public."BrowserEvidence" TO "service_role";

GRANT DELETE ON TABLE public."BrowserEvidence" TO "zooka_runtime";

GRANT INSERT ON TABLE public."BrowserEvidence" TO "zooka_runtime";

GRANT SELECT ON TABLE public."BrowserEvidence" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."BrowserEvidence" TO "zooka_runtime";

GRANT DELETE ON TABLE public."BrowserEvidence" TO "zooka_primary";

GRANT INSERT ON TABLE public."BrowserEvidence" TO "zooka_primary";

GRANT SELECT ON TABLE public."BrowserEvidence" TO "zooka_primary";

GRANT UPDATE ON TABLE public."BrowserEvidence" TO "zooka_primary";

GRANT SELECT ON TABLE public."BrowserEvidence" TO "zooka_service";

GRANT DELETE ON TABLE public."BrowserSession" TO "postgres";

GRANT INSERT ON TABLE public."BrowserSession" TO "postgres";

GRANT MAINTAIN ON TABLE public."BrowserSession" TO "postgres";

GRANT REFERENCES ON TABLE public."BrowserSession" TO "postgres";

GRANT SELECT ON TABLE public."BrowserSession" TO "postgres";

GRANT TRIGGER ON TABLE public."BrowserSession" TO "postgres";

GRANT TRUNCATE ON TABLE public."BrowserSession" TO "postgres";

GRANT UPDATE ON TABLE public."BrowserSession" TO "postgres";

GRANT DELETE ON TABLE public."BrowserSession" TO "service_role";

GRANT INSERT ON TABLE public."BrowserSession" TO "service_role";

GRANT MAINTAIN ON TABLE public."BrowserSession" TO "service_role";

GRANT REFERENCES ON TABLE public."BrowserSession" TO "service_role";

GRANT SELECT ON TABLE public."BrowserSession" TO "service_role";

GRANT TRIGGER ON TABLE public."BrowserSession" TO "service_role";

GRANT TRUNCATE ON TABLE public."BrowserSession" TO "service_role";

GRANT UPDATE ON TABLE public."BrowserSession" TO "service_role";

GRANT DELETE ON TABLE public."BrowserSession" TO "zooka_runtime";

GRANT INSERT ON TABLE public."BrowserSession" TO "zooka_runtime";

GRANT SELECT ON TABLE public."BrowserSession" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."BrowserSession" TO "zooka_runtime";

GRANT DELETE ON TABLE public."BrowserSession" TO "zooka_primary";

GRANT INSERT ON TABLE public."BrowserSession" TO "zooka_primary";

GRANT SELECT ON TABLE public."BrowserSession" TO "zooka_primary";

GRANT UPDATE ON TABLE public."BrowserSession" TO "zooka_primary";

GRANT SELECT ON TABLE public."BrowserSession" TO "zooka_service";

GRANT DELETE ON TABLE public."Organization" TO "postgres";

GRANT INSERT ON TABLE public."Organization" TO "postgres";

GRANT MAINTAIN ON TABLE public."Organization" TO "postgres";

GRANT REFERENCES ON TABLE public."Organization" TO "postgres";

GRANT SELECT ON TABLE public."Organization" TO "postgres";

GRANT TRIGGER ON TABLE public."Organization" TO "postgres";

GRANT TRUNCATE ON TABLE public."Organization" TO "postgres";

GRANT UPDATE ON TABLE public."Organization" TO "postgres";

GRANT DELETE ON TABLE public."Organization" TO "service_role";

GRANT INSERT ON TABLE public."Organization" TO "service_role";

GRANT MAINTAIN ON TABLE public."Organization" TO "service_role";

GRANT REFERENCES ON TABLE public."Organization" TO "service_role";

GRANT SELECT ON TABLE public."Organization" TO "service_role";

GRANT TRIGGER ON TABLE public."Organization" TO "service_role";

GRANT TRUNCATE ON TABLE public."Organization" TO "service_role";

GRANT UPDATE ON TABLE public."Organization" TO "service_role";

GRANT SELECT ON TABLE public."Organization" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."Organization" TO "zooka_runtime";

GRANT SELECT ON TABLE public."Organization" TO "zooka_primary";

GRANT UPDATE ON TABLE public."Organization" TO "zooka_primary";

GRANT INSERT ON TABLE public."Organization" TO "zooka_service";

GRANT SELECT ON TABLE public."Organization" TO "zooka_service";

GRANT DELETE ON TABLE public."OrganizationMember" TO "postgres";

GRANT INSERT ON TABLE public."OrganizationMember" TO "postgres";

GRANT MAINTAIN ON TABLE public."OrganizationMember" TO "postgres";

GRANT REFERENCES ON TABLE public."OrganizationMember" TO "postgres";

GRANT SELECT ON TABLE public."OrganizationMember" TO "postgres";

GRANT TRIGGER ON TABLE public."OrganizationMember" TO "postgres";

GRANT TRUNCATE ON TABLE public."OrganizationMember" TO "postgres";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "postgres";

GRANT DELETE ON TABLE public."OrganizationMember" TO "service_role";

GRANT INSERT ON TABLE public."OrganizationMember" TO "service_role";

GRANT MAINTAIN ON TABLE public."OrganizationMember" TO "service_role";

GRANT REFERENCES ON TABLE public."OrganizationMember" TO "service_role";

GRANT SELECT ON TABLE public."OrganizationMember" TO "service_role";

GRANT TRIGGER ON TABLE public."OrganizationMember" TO "service_role";

GRANT TRUNCATE ON TABLE public."OrganizationMember" TO "service_role";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "service_role";

GRANT DELETE ON TABLE public."OrganizationMember" TO "zooka_runtime";

GRANT INSERT ON TABLE public."OrganizationMember" TO "zooka_runtime";

GRANT SELECT ON TABLE public."OrganizationMember" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "zooka_runtime";

GRANT DELETE ON TABLE public."OrganizationMember" TO "zooka_primary";

GRANT INSERT ON TABLE public."OrganizationMember" TO "zooka_primary";

GRANT SELECT ON TABLE public."OrganizationMember" TO "zooka_primary";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "zooka_primary";

GRANT INSERT ON TABLE public."OrganizationMember" TO "zooka_service";

GRANT SELECT ON TABLE public."OrganizationMember" TO "zooka_service";

GRANT DELETE ON TABLE public."Project" TO "postgres";

GRANT INSERT ON TABLE public."Project" TO "postgres";

GRANT MAINTAIN ON TABLE public."Project" TO "postgres";

GRANT REFERENCES ON TABLE public."Project" TO "postgres";

GRANT SELECT ON TABLE public."Project" TO "postgres";

GRANT TRIGGER ON TABLE public."Project" TO "postgres";

GRANT TRUNCATE ON TABLE public."Project" TO "postgres";

GRANT UPDATE ON TABLE public."Project" TO "postgres";

GRANT DELETE ON TABLE public."Project" TO "service_role";

GRANT INSERT ON TABLE public."Project" TO "service_role";

GRANT MAINTAIN ON TABLE public."Project" TO "service_role";

GRANT REFERENCES ON TABLE public."Project" TO "service_role";

GRANT SELECT ON TABLE public."Project" TO "service_role";

GRANT TRIGGER ON TABLE public."Project" TO "service_role";

GRANT TRUNCATE ON TABLE public."Project" TO "service_role";

GRANT UPDATE ON TABLE public."Project" TO "service_role";

GRANT DELETE ON TABLE public."Project" TO "zooka_runtime";

GRANT INSERT ON TABLE public."Project" TO "zooka_runtime";

GRANT SELECT ON TABLE public."Project" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."Project" TO "zooka_runtime";

GRANT INSERT ON TABLE public."Project" TO "zooka_primary";

GRANT SELECT ON TABLE public."Project" TO "zooka_primary";

GRANT UPDATE ON TABLE public."Project" TO "zooka_primary";

GRANT SELECT ON TABLE public."Project" TO "zooka_service";

GRANT DELETE ON TABLE public."SchedulerRun" TO "postgres";

GRANT INSERT ON TABLE public."SchedulerRun" TO "postgres";

GRANT MAINTAIN ON TABLE public."SchedulerRun" TO "postgres";

GRANT REFERENCES ON TABLE public."SchedulerRun" TO "postgres";

GRANT SELECT ON TABLE public."SchedulerRun" TO "postgres";

GRANT TRIGGER ON TABLE public."SchedulerRun" TO "postgres";

GRANT TRUNCATE ON TABLE public."SchedulerRun" TO "postgres";

GRANT UPDATE ON TABLE public."SchedulerRun" TO "postgres";

GRANT DELETE ON TABLE public."SchedulerRun" TO "service_role";

GRANT INSERT ON TABLE public."SchedulerRun" TO "service_role";

GRANT MAINTAIN ON TABLE public."SchedulerRun" TO "service_role";

GRANT REFERENCES ON TABLE public."SchedulerRun" TO "service_role";

GRANT SELECT ON TABLE public."SchedulerRun" TO "service_role";

GRANT TRIGGER ON TABLE public."SchedulerRun" TO "service_role";

GRANT TRUNCATE ON TABLE public."SchedulerRun" TO "service_role";

GRANT UPDATE ON TABLE public."SchedulerRun" TO "service_role";

GRANT SELECT ON TABLE public."SchedulerRun" TO "zooka_service";

GRANT DELETE ON TABLE public."User" TO "postgres";

GRANT INSERT ON TABLE public."User" TO "postgres";

GRANT MAINTAIN ON TABLE public."User" TO "postgres";

GRANT REFERENCES ON TABLE public."User" TO "postgres";

GRANT SELECT ON TABLE public."User" TO "postgres";

GRANT TRIGGER ON TABLE public."User" TO "postgres";

GRANT TRUNCATE ON TABLE public."User" TO "postgres";

GRANT UPDATE ON TABLE public."User" TO "postgres";

GRANT DELETE ON TABLE public."User" TO "service_role";

GRANT INSERT ON TABLE public."User" TO "service_role";

GRANT MAINTAIN ON TABLE public."User" TO "service_role";

GRANT REFERENCES ON TABLE public."User" TO "service_role";

GRANT SELECT ON TABLE public."User" TO "service_role";

GRANT TRIGGER ON TABLE public."User" TO "service_role";

GRANT TRUNCATE ON TABLE public."User" TO "service_role";

GRANT UPDATE ON TABLE public."User" TO "service_role";

GRANT SELECT ON TABLE public."User" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."User" TO "zooka_runtime";

GRANT SELECT ON TABLE public."User" TO "zooka_primary";

GRANT UPDATE ON TABLE public."User" TO "zooka_primary";

GRANT INSERT ON TABLE public."User" TO "zooka_service";

GRANT SELECT ON TABLE public."User" TO "zooka_service";

GRANT UPDATE ON TABLE public."User" TO "zooka_service";

GRANT DELETE ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT INSERT ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT MAINTAIN ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT REFERENCES ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT SELECT ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT TRIGGER ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT TRUNCATE ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT UPDATE ON TABLE public."WorkspaceSecret" TO "postgres";

GRANT DELETE ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT INSERT ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT MAINTAIN ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT REFERENCES ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT SELECT ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT TRIGGER ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT TRUNCATE ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT UPDATE ON TABLE public."WorkspaceSecret" TO "service_role";

GRANT DELETE ON TABLE public."WorkspaceSecret" TO "zooka_runtime";

GRANT INSERT ON TABLE public."WorkspaceSecret" TO "zooka_runtime";

GRANT SELECT ON TABLE public."WorkspaceSecret" TO "zooka_runtime";

GRANT UPDATE ON TABLE public."WorkspaceSecret" TO "zooka_runtime";

GRANT DELETE ON TABLE public."WorkspaceSecret" TO "zooka_primary";

GRANT INSERT ON TABLE public."WorkspaceSecret" TO "zooka_primary";

GRANT SELECT ON TABLE public."WorkspaceSecret" TO "zooka_primary";

GRANT UPDATE ON TABLE public."WorkspaceSecret" TO "zooka_primary";

GRANT SELECT ON TABLE public."WorkspaceSecret" TO "zooka_service";

GRANT DELETE ON TABLE public."zooka_users" TO "postgres";

GRANT INSERT ON TABLE public."zooka_users" TO "postgres";

GRANT MAINTAIN ON TABLE public."zooka_users" TO "postgres";

GRANT REFERENCES ON TABLE public."zooka_users" TO "postgres";

GRANT SELECT ON TABLE public."zooka_users" TO "postgres";

GRANT TRIGGER ON TABLE public."zooka_users" TO "postgres";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "postgres";

GRANT UPDATE ON TABLE public."zooka_users" TO "postgres";

GRANT DELETE ON TABLE public."zooka_users" TO "anon";

GRANT INSERT ON TABLE public."zooka_users" TO "anon";

GRANT MAINTAIN ON TABLE public."zooka_users" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_users" TO "anon";

GRANT SELECT ON TABLE public."zooka_users" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_users" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "anon";

GRANT UPDATE ON TABLE public."zooka_users" TO "anon";

GRANT DELETE ON TABLE public."zooka_users" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_users" TO "authenticated";

GRANT MAINTAIN ON TABLE public."zooka_users" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_users" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_users" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_users" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_users" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_users" TO "service_role";

GRANT INSERT ON TABLE public."zooka_users" TO "service_role";

GRANT MAINTAIN ON TABLE public."zooka_users" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_users" TO "service_role";

GRANT SELECT ON TABLE public."zooka_users" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_users" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_users" TO "service_role";

GRANT DELETE ON TABLE public."zooka_wallets" TO "postgres";

GRANT INSERT ON TABLE public."zooka_wallets" TO "postgres";

GRANT MAINTAIN ON TABLE public."zooka_wallets" TO "postgres";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "postgres";

GRANT SELECT ON TABLE public."zooka_wallets" TO "postgres";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "postgres";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "postgres";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "postgres";

GRANT DELETE ON TABLE public."zooka_wallets" TO "anon";

GRANT INSERT ON TABLE public."zooka_wallets" TO "anon";

GRANT MAINTAIN ON TABLE public."zooka_wallets" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "anon";

GRANT SELECT ON TABLE public."zooka_wallets" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "anon";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "anon";

GRANT DELETE ON TABLE public."zooka_wallets" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_wallets" TO "authenticated";

GRANT MAINTAIN ON TABLE public."zooka_wallets" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_wallets" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_wallets" TO "service_role";

GRANT INSERT ON TABLE public."zooka_wallets" TO "service_role";

GRANT MAINTAIN ON TABLE public."zooka_wallets" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "service_role";

GRANT SELECT ON TABLE public."zooka_wallets" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "service_role";

GRANT SELECT ("id") ON TABLE public."AgentExecution" TO "zooka_platform";

GRANT SELECT ("taskId") ON TABLE public."AgentExecution" TO "zooka_platform";

GRANT SELECT ("organizationId") ON TABLE public."AgentExecution" TO "zooka_platform";

GRANT SELECT ("tool") ON TABLE public."AgentExecution" TO "zooka_platform";

GRANT SELECT ("status") ON TABLE public."AgentExecution" TO "zooka_platform";

GRANT SELECT ("leaseExpiresAt") ON TABLE public."AgentExecution" TO "zooka_platform";

GRANT SELECT ("id") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("title") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("instruction") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("ownerAgentId") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("status") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("createdAt") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("organizationId") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("payload") ON TABLE public."AgentTask" TO "zooka_platform";

GRANT SELECT ("id") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("finishedAt") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT INSERT ("status") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("status") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("claimedCount") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("succeededCount") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("failedCount") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("skippedCount") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("reclaimedCount") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("detail") ON TABLE public."SchedulerRun" TO "zooka_platform";

GRANT UPDATE ("error") ON TABLE public."SchedulerRun" TO "zooka_platform";

CREATE POLICY "AgentApproval_tenant_isolation" ON public."AgentApproval" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."AgentApproval" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "AgentDecision_tenant_isolation" ON public."AgentDecision" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."AgentDecision" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "AgentExecution_tenant_isolation" ON public."AgentExecution" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "scheduler_queue_read" ON public."AgentExecution" AS PERMISSIVE FOR SELECT TO "zooka_platform" USING (true);

CREATE POLICY "service_server_select" ON public."AgentExecution" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "AgentIdentity_tenant_isolation" ON public."AgentIdentity" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."AgentIdentity" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "AgentProject_tenant_isolation" ON public."AgentProject" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."AgentProject" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "primary_server_select" ON public."AgentSchedule" AS PERMISSIVE FOR SELECT TO "zooka_primary" USING (true);

CREATE POLICY "primary_server_update" ON public."AgentSchedule" AS PERMISSIVE FOR UPDATE TO "zooka_primary" USING (true) WITH CHECK (true);

CREATE POLICY "service_server_select" ON public."AgentSchedule" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "tenant_isolation" ON public."AgentSchedule" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "AgentTask_tenant_isolation" ON public."AgentTask" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "primary_server_insert" ON public."AgentTask" AS PERMISSIVE FOR INSERT TO "zooka_primary" WITH CHECK (true);

CREATE POLICY "primary_server_select" ON public."AgentTask" AS PERMISSIVE FOR SELECT TO "zooka_primary" USING (true);

CREATE POLICY "scheduler_queue_read" ON public."AgentTask" AS PERMISSIVE FOR SELECT TO "zooka_platform" USING (true);

CREATE POLICY "service_server_select" ON public."AgentTask" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "BrowserEvent_tenant_isolation" ON public."BrowserEvent" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."BrowserEvent" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "BrowserEvidence_tenant_isolation" ON public."BrowserEvidence" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."BrowserEvidence" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "BrowserSession_tenant_isolation" ON public."BrowserSession" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."BrowserSession" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "Organization_member_read" ON public."Organization" AS PERMISSIVE FOR SELECT TO "zooka_primary","zooka_runtime" USING (app_is_member(id));

CREATE POLICY "organization_member_read" ON public."Organization" AS PERMISSIVE FOR SELECT TO "zooka_primary","zooka_runtime" USING (((((id)::text = current_setting('app.organization_id'::text, true)) OR (EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."organizationId" = "Organization".id) AND ((m."userId")::text = current_setting('app.user_id'::text, true)))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "organization_owner_update" ON public."Organization" AS PERMISSIVE FOR UPDATE TO "zooka_primary","zooka_runtime" USING ((EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."organizationId" = "Organization".id) AND ((m."userId")::text = current_setting('app.user_id'::text, true)) AND ((m.role)::text = 'owner'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."organizationId" = "Organization".id) AND ((m."userId")::text = current_setting('app.user_id'::text, true)) AND ((m.role)::text = 'owner'::text)))));

CREATE POLICY "service_server_insert" ON public."Organization" AS PERMISSIVE FOR INSERT TO "zooka_service" WITH CHECK (true);

CREATE POLICY "service_server_select" ON public."Organization" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "OrganizationMember_self_read" ON public."OrganizationMember" AS PERMISSIVE FOR SELECT TO "zooka_primary","zooka_runtime" USING (app_is_member("organizationId"));

CREATE POLICY "service_server_insert" ON public."OrganizationMember" AS PERMISSIVE FOR INSERT TO "zooka_service" WITH CHECK (true);

CREATE POLICY "service_server_select" ON public."OrganizationMember" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "tenant_isolation" ON public."OrganizationMember" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING ((((("organizationId")::text = current_setting('app.organization_id'::text, true)) OR (("userId")::text = current_setting('app.user_id'::text, true))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "primary_server_insert" ON public."Project" AS PERMISSIVE FOR INSERT TO "zooka_primary" WITH CHECK (true);

CREATE POLICY "primary_server_select" ON public."Project" AS PERMISSIVE FOR SELECT TO "zooka_primary" USING (true);

CREATE POLICY "primary_server_update" ON public."Project" AS PERMISSIVE FOR UPDATE TO "zooka_primary" USING (true) WITH CHECK (true);

CREATE POLICY "service_server_select" ON public."Project" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "tenant_isolation" ON public."Project" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "scheduler_run_insert" ON public."SchedulerRun" AS PERMISSIVE FOR INSERT TO "zooka_platform" WITH CHECK (((status)::text = 'running'::text));

CREATE POLICY "scheduler_run_read" ON public."SchedulerRun" AS PERMISSIVE FOR SELECT TO "zooka_platform" USING (true);

CREATE POLICY "scheduler_run_update" ON public."SchedulerRun" AS PERMISSIVE FOR UPDATE TO "zooka_platform" USING (true) WITH CHECK (((status)::text = ANY ((ARRAY['finished'::character varying, 'idle'::character varying, 'failed'::character varying])::text[])));

CREATE POLICY "service_server_select" ON public."SchedulerRun" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "User_self_read" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_primary","zooka_runtime" USING ((id = auth.uid()));

CREATE POLICY "User_self_update" ON public."User" AS PERMISSIVE FOR UPDATE TO "zooka_primary","zooka_runtime" USING ((id = auth.uid())) WITH CHECK ((id = auth.uid()));

CREATE POLICY "service_server_insert" ON public."User" AS PERMISSIVE FOR INSERT TO "zooka_service" WITH CHECK (true);

CREATE POLICY "service_server_select" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);

CREATE POLICY "service_server_update" ON public."User" AS PERMISSIVE FOR UPDATE TO "zooka_service" USING (true) WITH CHECK (true);

CREATE POLICY "user_self_read" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_primary","zooka_runtime" USING (((id)::text = current_setting('app.user_id'::text, true)));

CREATE POLICY "user_self_update" ON public."User" AS PERMISSIVE FOR UPDATE TO "zooka_primary","zooka_runtime" USING (((id)::text = current_setting('app.user_id'::text, true))) WITH CHECK (((id)::text = current_setting('app.user_id'::text, true)));

CREATE POLICY "user_workspace_read" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_primary","zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."userId" = "User".id) AND ((m."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "WorkspaceSecret_tenant_isolation" ON public."WorkspaceSecret" AS PERMISSIVE FOR ALL TO "zooka_primary","zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));

CREATE POLICY "service_server_select" ON public."WorkspaceSecret" AS PERMISSIVE FOR SELECT TO "zooka_service" USING (true);
