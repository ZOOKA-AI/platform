-- Supabase EU isolated Preview alignment; schema-only, no customer data.
-- Candidate ebf7fab39fcff91f388eba34502e8093a21fd939.
-- Generated from read-only PostgreSQL catalogs on 2026-12-07.
-- Preserves all existing tables/columns, legacy policies and all data.
-- Apply only to bylfizytgayoefuyliix using an authenticated management connection.
-- No credentials, default-privilege changes, production switches or role passwords.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, extensions, pg_catalog;

DO $align$ BEGIN
 IF to_regclass('public.zooka_users') IS NULL OR to_regclass('public.zooka_wallets') IS NULL THEN
  RAISE EXCEPTION 'Refusing alignment: expected EU legacy schema is absent';
 END IF;
END $align$;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

DO $align$ BEGIN
 IF to_regrole('zooka_runtime') IS NULL THEN
  CREATE ROLE zooka_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
 END IF;
 IF to_regrole('zooka_app') IS NULL THEN
  CREATE ROLE zooka_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
 END IF;
 IF to_regrole('zooka_finance') IS NULL THEN
  CREATE ROLE zooka_finance NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='zooka_runtime' AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR NOT rolcanlogin)) THEN
  RAISE EXCEPTION 'Unsafe pre-existing zooka_runtime attributes';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='zooka_runtime')) THEN
  RAISE EXCEPTION 'zooka_runtime must not inherit any role';
 END IF;
END $align$;

GRANT USAGE ON SCHEMA public TO zooka_runtime, zooka_app, zooka_finance;
GRANT USAGE ON SCHEMA auth TO zooka_runtime, zooka_app;
DO $align$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO zooka_runtime',current_database()); END $align$;

CREATE SEQUENCE IF NOT EXISTS public."agent_memory_id_seq" AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1 NO CYCLE;

REVOKE ALL ON SEQUENCE public."agent_memory_id_seq" FROM PUBLIC, anon, authenticated;

CREATE SEQUENCE IF NOT EXISTS public."creative_usage_id_seq" AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1 NO CYCLE;

REVOKE ALL ON SEQUENCE public."creative_usage_id_seq" FROM PUBLIC, anon, authenticated;

CREATE SEQUENCE IF NOT EXISTS public."integrationaudit_id_seq" AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1 NO CYCLE;

REVOKE ALL ON SEQUENCE public."integrationaudit_id_seq" FROM PUBLIC, anon, authenticated;

CREATE SEQUENCE IF NOT EXISTS public."token_grants_id_seq" AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1 NO CYCLE;

REVOKE ALL ON SEQUENCE public."token_grants_id_seq" FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public."Account" (
  "userId" uuid NOT NULL,
  "type" character varying(255) NOT NULL,
  "provider" character varying(255) NOT NULL,
  "providerAccountId" character varying(255) NOT NULL,
  "refresh_token" text,
  "access_token" text,
  "expires_at" integer,
  "token_type" character varying(255),
  "scope" character varying(255),
  "id_token" text,
  "session_state" character varying(255)
);

CREATE TABLE IF NOT EXISTS public."AgentApproval" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "taskId" uuid,
  "requestedBy" uuid,
  "reason" text NOT NULL,
  "status" character varying(24) DEFAULT 'pending'::character varying NOT NULL,
  "decidedBy" character varying(64),
  "decidedAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL
);

CREATE TABLE IF NOT EXISTS public."AgentChannel" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "provider" character varying(16) NOT NULL,
  "externalId" character varying(64) NOT NULL,
  "displayName" character varying(120),
  "secretName" character varying(64) NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "messageCount" integer DEFAULT 0 NOT NULL,
  "lastSeenAt" timestamp with time zone,
  "createdBy" uuid,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."AgentDecision" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "agentId" uuid,
  "title" character varying(200) NOT NULL,
  "body" text NOT NULL,
  "state" character varying(24) DEFAULT 'PROPOSED'::character varying NOT NULL,
  "taskId" uuid,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL,
  "approvalId" uuid
);

CREATE TABLE IF NOT EXISTS public."AgentDeployment" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "environment" character varying(24) DEFAULT 'production'::character varying NOT NULL,
  "commitSha" character varying(64),
  "deploymentId" character varying(120),
  "status" character varying(24) DEFAULT 'pending'::character varying NOT NULL,
  "notes" text,
  "agentId" uuid,
  "rollbackOf" uuid,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "organizationId" character varying(64) DEFAULT 'unclaimed'::character varying NOT NULL
);

CREATE TABLE IF NOT EXISTS public."AgentExecution" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."AgentExportReplay" (
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "requestKey" uuid NOT NULL,
  "fingerprint" text NOT NULL,
  "responseBody" text NOT NULL
);

CREATE TABLE IF NOT EXISTS public."AgentIdentity" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."AgentLaunchPlan" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "title" character varying(200) NOT NULL,
  "brief" jsonb NOT NULL,
  "plan" jsonb NOT NULL,
  "steps" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdBy" character varying(64) DEFAULT 'owner'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."AgentProject" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."AgentSchedule" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."AgentTask" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."AgentTemplateLink" (
  "agentId" uuid NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "tokenHash" character varying(64) NOT NULL,
  "payload" jsonb NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "revokedAt" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."BrowserEvent" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "sessionId" uuid NOT NULL,
  "seq" integer NOT NULL,
  "kind" character varying(32) NOT NULL,
  "actor" character varying(16) DEFAULT 'agent'::character varying NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."BrowserEvidence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "sessionId" uuid NOT NULL,
  "label" character varying(120) NOT NULL,
  "url" text,
  "title" text,
  "path" text NOT NULL,
  "bytes" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."BrowserSession" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."CreditLedger" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "kind" character varying(16) NOT NULL,
  "credits" bigint NOT NULL,
  "idempotencyKey" character varying(200) NOT NULL,
  "reference" character varying(200),
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdBy" uuid,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."EmailSuppression" (
  "emailHash" character varying(64) NOT NULL,
  "reason" character varying(32) DEFAULT 'unsubscribed'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."EmailVerificationToken" (
  "tokenHash" character varying(64) NOT NULL,
  "userId" uuid NOT NULL,
  "expiresAt" timestamp without time zone NOT NULL,
  "usedAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."GrowthAudit" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "actorUserId" uuid,
  "action" character varying(48) NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."GrowthSettings" (
  "id" character varying(16) DEFAULT 'default'::character varying NOT NULL,
  "programEnabled" boolean DEFAULT true NOT NULL,
  "pointsWelcome" integer DEFAULT 20 NOT NULL,
  "pointsReferrerVerified" integer DEFAULT 50 NOT NULL,
  "pointsReferrerFirstTask" integer DEFAULT 100 NOT NULL,
  "pointsFirstTask" integer DEFAULT 30 NOT NULL,
  "ambassadorThreshold" integer DEFAULT 5 NOT NULL,
  "bonusAtTenReferrals" integer DEFAULT 500 NOT NULL,
  "monthlyBudgetPoints" integer DEFAULT 100000 NOT NULL,
  "emailInvitesEnabled" boolean DEFAULT false NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."InternalExecutionBudget" (
  "operationId" uuid NOT NULL,
  "month" date NOT NULL,
  "service" text NOT NULL,
  "maxDurationMs" integer NOT NULL,
  "reservedMicros" bigint NOT NULL,
  "actualMicros" bigint,
  "dispatchStartedAt" timestamp with time zone,
  "liveDeadlineAt" timestamp with time zone,
  "liveCallId" text,
  "liveEndedAt" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."LaunchTestingClaim" (
  "slot" integer NOT NULL,
  "userId" uuid NOT NULL,
  "claimedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."MailAddress" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "localPart" character varying(64) NOT NULL,
  "address" character varying(254) NOT NULL,
  "status" character varying(16) DEFAULT 'reserved'::character varying NOT NULL,
  "provider" character varying(16) DEFAULT 'hosted'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."MailAttachment" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "messageId" uuid NOT NULL,
  "filename" character varying(255) NOT NULL,
  "contentType" character varying(128) NOT NULL,
  "sizeBytes" integer NOT NULL,
  "storageKey" text,
  "status" character varying(12) DEFAULT 'pending'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."MailAudit" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid,
  "action" character varying(48) NOT NULL,
  "targetId" uuid,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."MailDraft" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "mailAddressId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "toAddresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "subject" text,
  "bodyText" text,
  "aiGenerated" boolean DEFAULT false NOT NULL,
  "status" character varying(12) DEFAULT 'draft'::character varying NOT NULL,
  "sentMessageId" uuid,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."MailMessage" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "mailAddressId" uuid NOT NULL,
  "provider" character varying(16) DEFAULT 'hosted'::character varying NOT NULL,
  "providerMessageId" text,
  "threadId" text,
  "direction" character varying(8) DEFAULT 'inbound'::character varying NOT NULL,
  "folder" character varying(12) DEFAULT 'inbox'::character varying NOT NULL,
  "fromAddress" character varying(254) NOT NULL,
  "fromName" text,
  "toAddresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "subject" text,
  "snippet" text,
  "bodyHtml" text,
  "bodyText" text,
  "receivedAt" timestamp with time zone DEFAULT now() NOT NULL,
  "isRead" boolean DEFAULT false NOT NULL,
  "hasAttachments" boolean DEFAULT false NOT NULL,
  "aiSummary" text,
  "aiSummaryAt" timestamp with time zone,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."PhoneOtp" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "phone" character varying(32) NOT NULL,
  "code_hash" character varying(64) NOT NULL,
  "ip" character varying(64),
  "attempts" integer DEFAULT 0 NOT NULL,
  "consumed_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."PlatformAuditLog" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "actorUserId" uuid,
  "action" character varying(64) NOT NULL,
  "target" character varying(256),
  "outcome" character varying(16) NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."PlatformFlag" (
  "key" character varying(64) NOT NULL,
  "value" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "note" text,
  "updatedBy" uuid,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."PlatformRole" (
  "userId" uuid NOT NULL,
  "role" character varying NOT NULL,
  "grantedBy" character varying(128) NOT NULL,
  "reason" text NOT NULL,
  "grantedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."ProjectDocument" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "projectId" uuid NOT NULL,
  "taskId" uuid,
  "title" character varying(200) NOT NULL,
  "format" character varying(16) DEFAULT 'markdown'::character varying NOT NULL,
  "body" text NOT NULL,
  "bytes" integer DEFAULT 0 NOT NULL,
  "createdBy" character varying(64) DEFAULT 'owner'::character varying NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."ReferralInvite" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "inviterUserId" uuid NOT NULL,
  "emailHash" character varying(64) NOT NULL,
  "status" character varying(16) DEFAULT 'sent'::character varying NOT NULL,
  "token" character varying(64) NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."ReferralProfile" (
  "userId" uuid NOT NULL,
  "code" character varying(24) NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."RewardLedger" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid,
  "userId" uuid NOT NULL,
  "kind" character varying(40) NOT NULL,
  "points" integer NOT NULL,
  "status" character varying(16) DEFAULT 'pending'::character varying NOT NULL,
  "idempotencyKey" character varying(160) NOT NULL,
  "referredUserId" uuid,
  "note" text,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "revokedAt" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."SchedulerRun" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

CREATE TABLE IF NOT EXISTS public."Session" (
  "sessionToken" character varying(255) NOT NULL,
  "userId" uuid NOT NULL,
  "expires" timestamp without time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public."StudioAsset" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "projectId" uuid,
  "kind" character varying(8) NOT NULL,
  "source" character varying(16) NOT NULL,
  "storagePath" text NOT NULL,
  "mimeType" character varying(64) NOT NULL,
  "bytes" integer NOT NULL,
  "width" integer,
  "height" integer,
  "durationSeconds" numeric(8,3),
  "status" character varying(16) DEFAULT 'ready'::character varying NOT NULL,
  "operation" jsonb,
  "parentAssetId" uuid,
  "label" character varying(200),
  "createdBy" character varying(64),
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."StudioSpendApproval" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" character varying(64) NOT NULL,
  "requestedBy" character varying(64) NOT NULL,
  "approvedBy" character varying(64),
  "projectId" uuid,
  "provider" character varying(32) NOT NULL,
  "modelId" character varying(120) NOT NULL,
  "capability" character varying(32) NOT NULL,
  "operation" character varying(64) NOT NULL,
  "maxCostUsd" numeric(10,4) NOT NULL,
  "quotedCostUsd" numeric(10,4) NOT NULL,
  "status" character varying(16) DEFAULT 'pending'::character varying NOT NULL,
  "idempotencyKey" character varying(120) NOT NULL,
  "expiresAt" timestamp without time zone NOT NULL,
  "approvedAt" timestamp without time zone,
  "consumedAt" timestamp without time zone,
  "consumedByJobId" character varying(120),
  "note" text,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."SupportConversation" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "waId" text NOT NULL,
  "profileName" text,
  "ticketRef" text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "language" text,
  "needsHuman" boolean DEFAULT false NOT NULL,
  "messageCount" integer DEFAULT 0 NOT NULL,
  "lastInboundAt" timestamp with time zone,
  "lastOutboundAt" timestamp with time zone,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."SupportMessage" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "conversationId" uuid NOT NULL,
  "waId" text NOT NULL,
  "direction" text NOT NULL,
  "messageId" text,
  "body" text,
  "intent" text,
  "model" text,
  "sendStatus" text,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."TikTokConnection" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "openId" character varying(128) NOT NULL,
  "displayName" character varying(200),
  "avatarUrl" text,
  "scopes" character varying(300),
  "encryptedTokens" text NOT NULL,
  "accessExpiresAt" timestamp without time zone,
  "refreshExpiresAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."TikTokPublishEvent" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "jobId" uuid NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "type" character varying(32) NOT NULL,
  "detail" character varying(300),
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."TikTokPublishJob" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "jobKey" character varying(128) NOT NULL,
  "mediaUrl" character varying(2048) NOT NULL,
  "caption" character varying(2200),
  "status" character varying(24) DEFAULT 'PENDING'::character varying NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "claimedAt" timestamp without time zone,
  "publishId" character varying(128),
  "lastError" character varying(300),
  "nextAttemptAt" timestamp without time zone,
  "lastAttemptAt" timestamp without time zone,
  "deadAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."TikTokUpload" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "publishId" character varying(128) NOT NULL,
  "fileName" character varying(255) NOT NULL,
  "fileSize" integer NOT NULL,
  "mimeType" character varying(64) NOT NULL,
  "status" character varying(32) DEFAULT 'INIT'::character varying NOT NULL,
  "failReason" character varying(200),
  "uploadedBytes" integer,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."VerificationToken" (
  "identifier" character varying(255) NOT NULL,
  "token" character varying(255) NOT NULL,
  "expires" timestamp without time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public."WebhookRateBucket" (
  "key" text NOT NULL,
  "bucket" bigint NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  "expiresAt" timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public."WorkspaceSecret" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "name" character varying(64) NOT NULL,
  "encryptedValue" text NOT NULL,
  "createdBy" uuid,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
  "lastUsedAt" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."WorkspaceSecretSettings" (
  "organizationId" uuid NOT NULL,
  "detectionEnabled" boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS public."WorkspaceSkill" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "name" character varying(64) NOT NULL,
  "description" text NOT NULL,
  "instructions" text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "createdBy" uuid,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."_selfhost_migrations" (
  "name" text NOT NULL,
  "applied_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."agent_memory" (
  "id" bigint DEFAULT nextval('agent_memory_id_seq'::regclass) NOT NULL,
  "user_id" text NOT NULL,
  "organization_id" text NOT NULL,
  "memory_key" text NOT NULL,
  "memory_value" text NOT NULL,
  "importance" integer DEFAULT 7 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."billing_event" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "provider" character varying(32) DEFAULT 'stripe'::character varying NOT NULL,
  "kind" character varying(64) NOT NULL,
  "external_id" character varying(255),
  "amount_cents" integer,
  "currency" character varying(8),
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."creative_credits" (
  "organization_id" text NOT NULL,
  "image_units" integer DEFAULT 0 NOT NULL,
  "video_units" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."creative_usage" (
  "id" bigint DEFAULT nextval('creative_usage_id_seq'::regclass) NOT NULL,
  "organization_id" text NOT NULL,
  "kind" character varying(16) NOT NULL,
  "source" character varying(16) NOT NULL,
  "weighted_tokens" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."file" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "uploaded_by" uuid,
  "bucket" character varying(64) DEFAULT 'workspace-files'::character varying NOT NULL,
  "path" text NOT NULL,
  "name" text NOT NULL,
  "mime_type" character varying(128),
  "size_bytes" bigint,
  "sha256" character varying(64),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."integration_audit" (
  "id" bigint DEFAULT nextval('integrationaudit_id_seq'::regclass) NOT NULL,
  "workspace_id" uuid,
  "user_id" uuid,
  "provider" character varying(32),
  "action" character varying(48) NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."integration_connection" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "provider" character varying(32) NOT NULL,
  "account_email" character varying(320),
  "scopes" text,
  "encrypted_tokens" text NOT NULL,
  "key_version" smallint DEFAULT 1 NOT NULL,
  "expires_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "provider_id" text,
  "display_name" text,
  "status" text DEFAULT 'connected'::text NOT NULL,
  "last_used_at" timestamp with time zone,
  "last_error" text,
  "connected_by" uuid
);

CREATE TABLE IF NOT EXISTS public."lead" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "external_key" text,
  "name" text,
  "phone" text,
  "service" text,
  "city" text,
  "source" text,
  "status" text DEFAULT 'new'::text NOT NULL,
  "notes" text,
  "last_contact_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."mcp_api_key" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "created_by_user_id" text,
  "name" character varying(80) NOT NULL,
  "key_prefix" character varying(20) NOT NULL,
  "key_hash" character varying(64) NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."price_snapshot" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider" character varying(32) DEFAULT 'stripe'::character varying NOT NULL,
  "price_id" character varying(128) NOT NULL,
  "product_id" character varying(128),
  "plan" character varying(32) NOT NULL,
  "currency" character varying(8) DEFAULT 'usd'::character varying NOT NULL,
  "unit_amount" integer NOT NULL,
  "interval" character varying(16) DEFAULT 'month'::character varying NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."publish_post" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "external_id" text,
  "channel" character varying(24) NOT NULL,
  "caption" text NOT NULL,
  "media_url" text,
  "status" character varying(16) DEFAULT 'queued'::character varying NOT NULL,
  "provider_id" text,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."token_grants" (
  "id" bigint DEFAULT nextval('token_grants_id_seq'::regclass) NOT NULL,
  "organization_id" text NOT NULL,
  "grant_key" text NOT NULL,
  "plan" text NOT NULL,
  "weighted" bigint NOT NULL,
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."token_wallets" (
  "organization_id" text NOT NULL,
  "plan" text NOT NULL,
  "weighted_remaining" bigint DEFAULT 0 NOT NULL,
  "period_start" timestamp with time zone,
  "period_end" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."usage_counter" (
  "workspace_id" uuid NOT NULL,
  "metric" character varying(32) NOT NULL,
  "period_start" date NOT NULL,
  "used" bigint DEFAULT 0 NOT NULL,
  "limit_value" bigint,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."Chat" ADD COLUMN IF NOT EXISTS "deletedAt" timestamp without time zone;

ALTER TABLE public."Document" ADD COLUMN IF NOT EXISTS "embedding" vector(1536);

ALTER TABLE public."MediaJob" ADD COLUMN IF NOT EXISTS "provider" character varying(32);

ALTER TABLE public."MediaJob" ADD COLUMN IF NOT EXISTS "providerRef" text;

ALTER TABLE public."MediaJob" ADD COLUMN IF NOT EXISTS "model" character varying(64);

ALTER TABLE public."MediaJob" ADD COLUMN IF NOT EXISTS "estimatedCostUsd" numeric(10,4);

ALTER TABLE public."MediaJob" ADD COLUMN IF NOT EXISTS "costUsd" numeric(10,4);

ALTER TABLE public."Organization" ADD COLUMN IF NOT EXISTS "slug" character varying(64);

ALTER TABLE public."Organization" ADD COLUMN IF NOT EXISTS "ownerId" uuid;

ALTER TABLE public."Organization" ADD COLUMN IF NOT EXISTS "plan" character varying(32) DEFAULT 'free'::character varying NOT NULL;

ALTER TABLE public."Organization" ADD COLUMN IF NOT EXISTS "deletedAt" timestamp without time zone;

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "name" character varying(255);

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "emailVerified" timestamp without time zone;

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "image" text;

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "emailVerifiedAt" timestamp without time zone;

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "createdAt" timestamp without time zone DEFAULT now();

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "signupSource" character varying(64);

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "signupMedium" character varying(64);

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "signupCampaign" character varying(64);

ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "signupReferrer" character varying(190);

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."Account"'::regclass AND conname='Account_pkey') THEN
    ALTER TABLE public."Account" ADD CONSTRAINT "Account_pkey" PRIMARY KEY (provider, "providerAccountId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentApproval"'::regclass AND conname='AgentApproval_pkey') THEN
    ALTER TABLE public."AgentApproval" ADD CONSTRAINT "AgentApproval_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentChannel"'::regclass AND conname='AgentChannel_pkey') THEN
    ALTER TABLE public."AgentChannel" ADD CONSTRAINT "AgentChannel_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentDecision"'::regclass AND conname='AgentDecision_pkey') THEN
    ALTER TABLE public."AgentDecision" ADD CONSTRAINT "AgentDecision_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentDeployment"'::regclass AND conname='AgentDeployment_pkey') THEN
    ALTER TABLE public."AgentDeployment" ADD CONSTRAINT "AgentDeployment_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExecution"'::regclass AND conname='AgentExecution_pkey') THEN
    ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExportReplay"'::regclass AND conname='AgentExportReplay_pkey') THEN
    ALTER TABLE public."AgentExportReplay" ADD CONSTRAINT "AgentExportReplay_pkey" PRIMARY KEY ("organizationId", "userId", "requestKey");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentIdentity"'::regclass AND conname='AgentIdentity_pkey') THEN
    ALTER TABLE public."AgentIdentity" ADD CONSTRAINT "AgentIdentity_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentLaunchPlan"'::regclass AND conname='AgentLaunchPlan_pkey') THEN
    ALTER TABLE public."AgentLaunchPlan" ADD CONSTRAINT "AgentLaunchPlan_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentProject"'::regclass AND conname='AgentProject_pkey') THEN
    ALTER TABLE public."AgentProject" ADD CONSTRAINT "AgentProject_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentSchedule"'::regclass AND conname='AgentSchedule_pkey') THEN
    ALTER TABLE public."AgentSchedule" ADD CONSTRAINT "AgentSchedule_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentTask"'::regclass AND conname='AgentTask_pkey') THEN
    ALTER TABLE public."AgentTask" ADD CONSTRAINT "AgentTask_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentTemplateLink"'::regclass AND conname='AgentTemplateLink_pkey') THEN
    ALTER TABLE public."AgentTemplateLink" ADD CONSTRAINT "AgentTemplateLink_pkey" PRIMARY KEY ("agentId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserEvent"'::regclass AND conname='BrowserEvent_pkey') THEN
    ALTER TABLE public."BrowserEvent" ADD CONSTRAINT "BrowserEvent_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserEvidence"'::regclass AND conname='BrowserEvidence_pkey') THEN
    ALTER TABLE public."BrowserEvidence" ADD CONSTRAINT "BrowserEvidence_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserSession"'::regclass AND conname='BrowserSession_pkey') THEN
    ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."CreditLedger"'::regclass AND conname='CreditLedger_pkey') THEN
    ALTER TABLE public."CreditLedger" ADD CONSTRAINT "CreditLedger_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."EmailSuppression"'::regclass AND conname='EmailSuppression_emailHash_key') THEN
    ALTER TABLE public."EmailSuppression" ADD CONSTRAINT "EmailSuppression_emailHash_key" PRIMARY KEY ("emailHash");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."EmailVerificationToken"'::regclass AND conname='EmailVerificationToken_pkey') THEN
    ALTER TABLE public."EmailVerificationToken" ADD CONSTRAINT "EmailVerificationToken_pkey" PRIMARY KEY ("tokenHash");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."GrowthAudit"'::regclass AND conname='GrowthAudit_pkey') THEN
    ALTER TABLE public."GrowthAudit" ADD CONSTRAINT "GrowthAudit_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."GrowthSettings"'::regclass AND conname='GrowthSettings_pkey') THEN
    ALTER TABLE public."GrowthSettings" ADD CONSTRAINT "GrowthSettings_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."InternalExecutionBudget"'::regclass AND conname='InternalExecutionBudget_pkey') THEN
    ALTER TABLE public."InternalExecutionBudget" ADD CONSTRAINT "InternalExecutionBudget_pkey" PRIMARY KEY ("operationId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."LaunchTestingClaim"'::regclass AND conname='LaunchTestingClaim_pkey') THEN
    ALTER TABLE public."LaunchTestingClaim" ADD CONSTRAINT "LaunchTestingClaim_pkey" PRIMARY KEY (slot);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_pkey') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAttachment"'::regclass AND conname='MailAttachment_pkey') THEN
    ALTER TABLE public."MailAttachment" ADD CONSTRAINT "MailAttachment_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAudit"'::regclass AND conname='MailAudit_pkey') THEN
    ALTER TABLE public."MailAudit" ADD CONSTRAINT "MailAudit_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailDraft"'::regclass AND conname='MailDraft_pkey') THEN
    ALTER TABLE public."MailDraft" ADD CONSTRAINT "MailDraft_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailMessage"'::regclass AND conname='MailMessage_pkey') THEN
    ALTER TABLE public."MailMessage" ADD CONSTRAINT "MailMessage_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PhoneOtp"'::regclass AND conname='PhoneOtp_pkey') THEN
    ALTER TABLE public."PhoneOtp" ADD CONSTRAINT "PhoneOtp_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PlatformAuditLog"'::regclass AND conname='PlatformAuditLog_pkey') THEN
    ALTER TABLE public."PlatformAuditLog" ADD CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PlatformFlag"'::regclass AND conname='PlatformFlag_pkey') THEN
    ALTER TABLE public."PlatformFlag" ADD CONSTRAINT "PlatformFlag_pkey" PRIMARY KEY (key);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PlatformRole"'::regclass AND conname='PlatformRole_pkey') THEN
    ALTER TABLE public."PlatformRole" ADD CONSTRAINT "PlatformRole_pkey" PRIMARY KEY ("userId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ProjectDocument"'::regclass AND conname='ProjectDocument_pkey') THEN
    ALTER TABLE public."ProjectDocument" ADD CONSTRAINT "ProjectDocument_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ReferralInvite"'::regclass AND conname='ReferralInvite_pkey') THEN
    ALTER TABLE public."ReferralInvite" ADD CONSTRAINT "ReferralInvite_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ReferralProfile"'::regclass AND conname='ReferralProfile_pkey') THEN
    ALTER TABLE public."ReferralProfile" ADD CONSTRAINT "ReferralProfile_pkey" PRIMARY KEY ("userId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."RewardLedger"'::regclass AND conname='RewardLedger_pkey') THEN
    ALTER TABLE public."RewardLedger" ADD CONSTRAINT "RewardLedger_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."SchedulerRun"'::regclass AND conname='SchedulerRun_pkey') THEN
    ALTER TABLE public."SchedulerRun" ADD CONSTRAINT "SchedulerRun_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."Session"'::regclass AND conname='Session_pkey') THEN
    ALTER TABLE public."Session" ADD CONSTRAINT "Session_pkey" PRIMARY KEY ("sessionToken");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioAsset"'::regclass AND conname='StudioAsset_pkey') THEN
    ALTER TABLE public."StudioAsset" ADD CONSTRAINT "StudioAsset_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioSpendApproval"'::regclass AND conname='StudioSpendApproval_pkey') THEN
    ALTER TABLE public."StudioSpendApproval" ADD CONSTRAINT "StudioSpendApproval_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."SupportConversation"'::regclass AND conname='SupportConversation_pkey') THEN
    ALTER TABLE public."SupportConversation" ADD CONSTRAINT "SupportConversation_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."SupportMessage"'::regclass AND conname='SupportMessage_pkey') THEN
    ALTER TABLE public."SupportMessage" ADD CONSTRAINT "SupportMessage_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokConnection"'::regclass AND conname='TikTokConnection_pkey') THEN
    ALTER TABLE public."TikTokConnection" ADD CONSTRAINT "TikTokConnection_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishEvent"'::regclass AND conname='TikTokPublishEvent_pkey') THEN
    ALTER TABLE public."TikTokPublishEvent" ADD CONSTRAINT "TikTokPublishEvent_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishJob"'::regclass AND conname='TikTokPublishJob_pkey') THEN
    ALTER TABLE public."TikTokPublishJob" ADD CONSTRAINT "TikTokPublishJob_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokUpload"'::regclass AND conname='TikTokUpload_pkey') THEN
    ALTER TABLE public."TikTokUpload" ADD CONSTRAINT "TikTokUpload_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."VerificationToken"'::regclass AND conname='VerificationToken_pkey') THEN
    ALTER TABLE public."VerificationToken" ADD CONSTRAINT "VerificationToken_pkey" PRIMARY KEY (identifier, token);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WebhookRateBucket"'::regclass AND conname='WebhookRateBucket_pkey') THEN
    ALTER TABLE public."WebhookRateBucket" ADD CONSTRAINT "WebhookRateBucket_pkey" PRIMARY KEY (key, bucket);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSecret"'::regclass AND conname='WorkspaceSecret_pkey') THEN
    ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSecretSettings"'::regclass AND conname='WorkspaceSecretSettings_pkey') THEN
    ALTER TABLE public."WorkspaceSecretSettings" ADD CONSTRAINT "WorkspaceSecretSettings_pkey" PRIMARY KEY ("organizationId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSkill"'::regclass AND conname='WorkspaceSkill_pkey') THEN
    ALTER TABLE public."WorkspaceSkill" ADD CONSTRAINT "WorkspaceSkill_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."_selfhost_migrations"'::regclass AND conname='_selfhost_migrations_pkey') THEN
    ALTER TABLE public."_selfhost_migrations" ADD CONSTRAINT "_selfhost_migrations_pkey" PRIMARY KEY (name);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."agent_memory"'::regclass AND conname='agent_memory_pkey') THEN
    ALTER TABLE public."agent_memory" ADD CONSTRAINT "agent_memory_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."billing_event"'::regclass AND conname='billingevent_pkey') THEN
    ALTER TABLE public."billing_event" ADD CONSTRAINT "billingevent_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."creative_credits"'::regclass AND conname='creative_credits_pkey') THEN
    ALTER TABLE public."creative_credits" ADD CONSTRAINT "creative_credits_pkey" PRIMARY KEY (organization_id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."creative_usage"'::regclass AND conname='creative_usage_pkey') THEN
    ALTER TABLE public."creative_usage" ADD CONSTRAINT "creative_usage_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."file"'::regclass AND conname='file_pkey') THEN
    ALTER TABLE public."file" ADD CONSTRAINT "file_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."integration_audit"'::regclass AND conname='integrationaudit_pkey') THEN
    ALTER TABLE public."integration_audit" ADD CONSTRAINT "integrationaudit_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."integration_connection"'::regclass AND conname='integrationconnection_pkey') THEN
    ALTER TABLE public."integration_connection" ADD CONSTRAINT "integrationconnection_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."lead"'::regclass AND conname='lead_pkey') THEN
    ALTER TABLE public."lead" ADD CONSTRAINT "lead_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."mcp_api_key"'::regclass AND conname='mcp_api_key_pkey') THEN
    ALTER TABLE public."mcp_api_key" ADD CONSTRAINT "mcp_api_key_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."price_snapshot"'::regclass AND conname='pricesnapshot_pkey') THEN
    ALTER TABLE public."price_snapshot" ADD CONSTRAINT "pricesnapshot_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."publish_post"'::regclass AND conname='publish_post_pkey') THEN
    ALTER TABLE public."publish_post" ADD CONSTRAINT "publish_post_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."token_grants"'::regclass AND conname='token_grants_pkey') THEN
    ALTER TABLE public."token_grants" ADD CONSTRAINT "token_grants_pkey" PRIMARY KEY (id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."token_wallets"'::regclass AND conname='token_wallets_pkey') THEN
    ALTER TABLE public."token_wallets" ADD CONSTRAINT "token_wallets_pkey" PRIMARY KEY (organization_id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."usage_counter"'::regclass AND conname='usagecounter_pkey') THEN
    ALTER TABLE public."usage_counter" ADD CONSTRAINT "usagecounter_pkey" PRIMARY KEY (workspace_id, metric, period_start);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentChannel"'::regclass AND conname='AgentChannel_organizationId_provider_externalId_key') THEN
    ALTER TABLE public."AgentChannel" ADD CONSTRAINT "AgentChannel_organizationId_provider_externalId_key" UNIQUE ("organizationId", provider, "externalId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentIdentity"'::regclass AND conname='AgentIdentity_slug_key') THEN
    ALTER TABLE public."AgentIdentity" ADD CONSTRAINT "AgentIdentity_slug_key" UNIQUE (slug);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentProject"'::regclass AND conname='AgentProject_id_organizationId_key') THEN
    ALTER TABLE public."AgentProject" ADD CONSTRAINT "AgentProject_id_organizationId_key" UNIQUE (id, "organizationId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentTemplateLink"'::regclass AND conname='AgentTemplateLink_tokenHash_key') THEN
    ALTER TABLE public."AgentTemplateLink" ADD CONSTRAINT "AgentTemplateLink_tokenHash_key" UNIQUE ("tokenHash");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."LaunchTestingClaim"'::regclass AND conname='LaunchTestingClaim_userId_key') THEN
    ALTER TABLE public."LaunchTestingClaim" ADD CONSTRAINT "LaunchTestingClaim_userId_key" UNIQUE ("userId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_address_key') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_address_key" UNIQUE (address);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_localPart_key') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_localPart_key" UNIQUE ("localPart");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ReferralInvite"'::regclass AND conname='ReferralInvite_inviter_email_key') THEN
    ALTER TABLE public."ReferralInvite" ADD CONSTRAINT "ReferralInvite_inviter_email_key" UNIQUE ("inviterUserId", "emailHash");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ReferralInvite"'::regclass AND conname='ReferralInvite_token_key') THEN
    ALTER TABLE public."ReferralInvite" ADD CONSTRAINT "ReferralInvite_token_key" UNIQUE (token);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ReferralProfile"'::regclass AND conname='ReferralProfile_code_key') THEN
    ALTER TABLE public."ReferralProfile" ADD CONSTRAINT "ReferralProfile_code_key" UNIQUE (code);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."RewardLedger"'::regclass AND conname='RewardLedger_idempotencyKey_key') THEN
    ALTER TABLE public."RewardLedger" ADD CONSTRAINT "RewardLedger_idempotencyKey_key" UNIQUE ("idempotencyKey");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."SupportConversation"'::regclass AND conname='SupportConversation_waId_key') THEN
    ALTER TABLE public."SupportConversation" ADD CONSTRAINT "SupportConversation_waId_key" UNIQUE ("waId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokConnection"'::regclass AND conname='TikTokConnection_organization_user_key') THEN
    ALTER TABLE public."TikTokConnection" ADD CONSTRAINT "TikTokConnection_organization_user_key" UNIQUE ("organizationId", "userId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokUpload"'::regclass AND conname='TikTokUpload_publish_key') THEN
    ALTER TABLE public."TikTokUpload" ADD CONSTRAINT "TikTokUpload_publish_key" UNIQUE ("publishId");
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSecret"'::regclass AND conname='WorkspaceSecret_organizationId_name_key') THEN
    ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_organizationId_name_key" UNIQUE ("organizationId", name);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSkill"'::regclass AND conname='WorkspaceSkill_organizationId_name_key') THEN
    ALTER TABLE public."WorkspaceSkill" ADD CONSTRAINT "WorkspaceSkill_organizationId_name_key" UNIQUE ("organizationId", name);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."agent_memory"'::regclass AND conname='agent_memory_user_id_organization_id_memory_key_key') THEN
    ALTER TABLE public."agent_memory" ADD CONSTRAINT "agent_memory_user_id_organization_id_memory_key_key" UNIQUE (user_id, organization_id, memory_key);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."file"'::regclass AND conname='file_bucket_path_key') THEN
    ALTER TABLE public."file" ADD CONSTRAINT "file_bucket_path_key" UNIQUE (bucket, path);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."integration_connection"'::regclass AND conname='integrationconnection_workspace_id_provider_key') THEN
    ALTER TABLE public."integration_connection" ADD CONSTRAINT "integrationconnection_workspace_id_provider_key" UNIQUE (workspace_id, provider);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."mcp_api_key"'::regclass AND conname='mcp_api_key_key_hash_key') THEN
    ALTER TABLE public."mcp_api_key" ADD CONSTRAINT "mcp_api_key_key_hash_key" UNIQUE (key_hash);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."price_snapshot"'::regclass AND conname='pricesnapshot_provider_price_id_key') THEN
    ALTER TABLE public."price_snapshot" ADD CONSTRAINT "pricesnapshot_provider_price_id_key" UNIQUE (provider, price_id);
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExecution"'::regclass AND conname='AgentExecution_status_check') THEN
    ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_status_check" CHECK (((status)::text = ANY ((ARRAY['running'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'timed_out'::character varying, 'cancelled'::character varying, 'rejected'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExportReplay"'::regclass AND conname='AgentExportReplay_fingerprint_check') THEN
    ALTER TABLE public."AgentExportReplay" ADD CONSTRAINT "AgentExportReplay_fingerprint_check" CHECK ((length(fingerprint) = 64));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserEvent"'::regclass AND conname='BrowserEvent_actor_check') THEN
    ALTER TABLE public."BrowserEvent" ADD CONSTRAINT "BrowserEvent_actor_check" CHECK (((actor)::text = ANY ((ARRAY['agent'::character varying, 'human'::character varying, 'system'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserSession"'::regclass AND conname='BrowserSession_control_check') THEN
    ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_control_check" CHECK ((("controlHolder")::text = ANY ((ARRAY['agent'::character varying, 'human'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserSession"'::regclass AND conname='BrowserSession_status_check') THEN
    ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_status_check" CHECK (((status)::text = ANY ((ARRAY['created'::character varying, 'starting'::character varying, 'ready'::character varying, 'running'::character varying, 'paused'::character varying, 'taken_over'::character varying, 'stopping'::character varying, 'stopped'::character varying, 'expired'::character varying, 'failed'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."CreditLedger"'::regclass AND conname='CreditLedger_kind_check') THEN
    ALTER TABLE public."CreditLedger" ADD CONSTRAINT "CreditLedger_kind_check" CHECK (((kind)::text = ANY ((ARRAY['topup'::character varying, 'spend'::character varying, 'hold'::character varying, 'release'::character varying, 'settle'::character varying, 'refund'::character varying, 'adjust'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."CreditLedger"'::regclass AND conname='CreditLedger_sign_by_kind') THEN
    ALTER TABLE public."CreditLedger" ADD CONSTRAINT "CreditLedger_sign_by_kind" CHECK (((((kind)::text = ANY ((ARRAY['topup'::character varying, 'release'::character varying])::text[])) AND (credits > 0)) OR (((kind)::text = ANY ((ARRAY['spend'::character varying, 'hold'::character varying])::text[])) AND (credits < 0)) OR (((kind)::text = 'refund'::text) AND (credits <= 0)) OR (((kind)::text = 'settle'::text) AND (credits = 0)) OR (((kind)::text = 'adjust'::text) AND (credits <> 0))));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."InternalExecutionBudget"'::regclass AND conname='InternalExecutionBudget_check') THEN
    ALTER TABLE public."InternalExecutionBudget" ADD CONSTRAINT "InternalExecutionBudget_check" CHECK ((("actualMicros" >= 0) AND ("actualMicros" <= "reservedMicros")));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."InternalExecutionBudget"'::regclass AND conname='InternalExecutionBudget_maxDurationMs_check') THEN
    ALTER TABLE public."InternalExecutionBudget" ADD CONSTRAINT "InternalExecutionBudget_maxDurationMs_check" CHECK ((("maxDurationMs" >= 1) AND ("maxDurationMs" <= 3600000)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."InternalExecutionBudget"'::regclass AND conname='InternalExecutionBudget_reservedMicros_check') THEN
    ALTER TABLE public."InternalExecutionBudget" ADD CONSTRAINT "InternalExecutionBudget_reservedMicros_check" CHECK ((("reservedMicros" >= 1) AND ("reservedMicros" <= 50000000)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."InternalExecutionBudget"'::regclass AND conname='InternalExecutionBudget_service_check') THEN
    ALTER TABLE public."InternalExecutionBudget" ADD CONSTRAINT "InternalExecutionBudget_service_check" CHECK ((service = ANY (ARRAY['computer'::text, 'live'::text])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."LaunchTestingClaim"'::regclass AND conname='LaunchTestingClaim_slot_check') THEN
    ALTER TABLE public."LaunchTestingClaim" ADD CONSTRAINT "LaunchTestingClaim_slot_check" CHECK (((slot >= 1) AND (slot <= 20)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_address_shape_check') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_address_shape_check" CHECK (((address)::text = (("localPart")::text || '@zooka-ai.com'::text)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_localPart_lower_check') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_localPart_lower_check" CHECK ((("localPart")::text = lower(("localPart")::text)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_provider_check') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_provider_check" CHECK (((provider)::text = ANY ((ARRAY['hosted'::character varying, 'gmail'::character varying, 'outlook'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_status_check') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_status_check" CHECK (((status)::text = ANY ((ARRAY['reserved'::character varying, 'active'::character varying, 'suspended'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAttachment"'::regclass AND conname='MailAttachment_status_check') THEN
    ALTER TABLE public."MailAttachment" ADD CONSTRAINT "MailAttachment_status_check" CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'stored'::character varying, 'rejected'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailDraft"'::regclass AND conname='MailDraft_status_check') THEN
    ALTER TABLE public."MailDraft" ADD CONSTRAINT "MailDraft_status_check" CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'discarded'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailMessage"'::regclass AND conname='MailMessage_direction_check') THEN
    ALTER TABLE public."MailMessage" ADD CONSTRAINT "MailMessage_direction_check" CHECK (((direction)::text = ANY ((ARRAY['inbound'::character varying, 'outbound'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailMessage"'::regclass AND conname='MailMessage_folder_check') THEN
    ALTER TABLE public."MailMessage" ADD CONSTRAINT "MailMessage_folder_check" CHECK (((folder)::text = ANY ((ARRAY['inbox'::character varying, 'sent'::character varying, 'drafts'::character varying, 'archive'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PlatformRole"'::regclass AND conname='PlatformRole_role_check') THEN
    ALTER TABLE public."PlatformRole" ADD CONSTRAINT "PlatformRole_role_check" CHECK (((role)::text = ANY ((ARRAY['super_admin'::character varying, 'admin'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioAsset"'::regclass AND conname='StudioAsset_kind_allowed') THEN
    ALTER TABLE public."StudioAsset" ADD CONSTRAINT "StudioAsset_kind_allowed" CHECK (((kind)::text = ANY ((ARRAY['image'::character varying, 'video'::character varying, 'audio'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioAsset"'::regclass AND conname='StudioAsset_source_allowed') THEN
    ALTER TABLE public."StudioAsset" ADD CONSTRAINT "StudioAsset_source_allowed" CHECK (((source)::text = ANY ((ARRAY['upload'::character varying, 'derived'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioAsset"'::regclass AND conname='StudioAsset_status_allowed') THEN
    ALTER TABLE public."StudioAsset" ADD CONSTRAINT "StudioAsset_status_allowed" CHECK (((status)::text = ANY ((ARRAY['processing'::character varying, 'ready'::character varying, 'failed'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioSpendApproval"'::regclass AND conname='StudioSpendApproval_approved_names_actor') THEN
    ALTER TABLE public."StudioSpendApproval" ADD CONSTRAINT "StudioSpendApproval_approved_names_actor" CHECK ((((status)::text <> ALL ((ARRAY['approved'::character varying, 'consumed'::character varying, 'uncertain'::character varying])::text[])) OR ("approvedBy" IS NOT NULL)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioSpendApproval"'::regclass AND conname='StudioSpendApproval_consumed_names_job') THEN
    ALTER TABLE public."StudioSpendApproval" ADD CONSTRAINT "StudioSpendApproval_consumed_names_job" CHECK ((((status)::text <> 'consumed'::text) OR ("consumedByJobId" IS NOT NULL)));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioSpendApproval"'::regclass AND conname='StudioSpendApproval_status_check') THEN
    ALTER TABLE public."StudioSpendApproval" ADD CONSTRAINT "StudioSpendApproval_status_check" CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'consumed'::character varying, 'revoked'::character varying, 'uncertain'::character varying])::text[])));
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."Account"'::regclass AND conname='Account_userId_fkey') THEN
    ALTER TABLE public."Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentApproval"'::regclass AND conname='AgentApproval_requestedBy_AgentIdentity_id_fk') THEN
    ALTER TABLE public."AgentApproval" ADD CONSTRAINT "AgentApproval_requestedBy_AgentIdentity_id_fk" FOREIGN KEY ("requestedBy") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentApproval"'::regclass AND conname='AgentApproval_taskId_AgentTask_id_fk') THEN
    ALTER TABLE public."AgentApproval" ADD CONSTRAINT "AgentApproval_taskId_AgentTask_id_fk" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentChannel"'::regclass AND conname='AgentChannel_createdBy_fkey') THEN
    ALTER TABLE public."AgentChannel" ADD CONSTRAINT "AgentChannel_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentChannel"'::regclass AND conname='AgentChannel_organizationId_fkey') THEN
    ALTER TABLE public."AgentChannel" ADD CONSTRAINT "AgentChannel_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentDecision"'::regclass AND conname='AgentDecision_agentId_AgentIdentity_id_fk') THEN
    ALTER TABLE public."AgentDecision" ADD CONSTRAINT "AgentDecision_agentId_AgentIdentity_id_fk" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentDecision"'::regclass AND conname='AgentDecision_taskId_AgentTask_id_fk') THEN
    ALTER TABLE public."AgentDecision" ADD CONSTRAINT "AgentDecision_taskId_AgentTask_id_fk" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentDeployment"'::regclass AND conname='AgentDeployment_agentId_AgentIdentity_id_fk') THEN
    ALTER TABLE public."AgentDeployment" ADD CONSTRAINT "AgentDeployment_agentId_AgentIdentity_id_fk" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExecution"'::regclass AND conname='AgentExecution_agentId_fkey') THEN
    ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExecution"'::regclass AND conname='AgentExecution_taskId_fkey') THEN
    ALTER TABLE public."AgentExecution" ADD CONSTRAINT "AgentExecution_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExportReplay"'::regclass AND conname='AgentExportReplay_organizationId_fkey') THEN
    ALTER TABLE public."AgentExportReplay" ADD CONSTRAINT "AgentExportReplay_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentExportReplay"'::regclass AND conname='AgentExportReplay_userId_fkey') THEN
    ALTER TABLE public."AgentExportReplay" ADD CONSTRAINT "AgentExportReplay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentIdentity"'::regclass AND conname='AgentIdentity_projectId_fkey') THEN
    ALTER TABLE public."AgentIdentity" ADD CONSTRAINT "AgentIdentity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentProject"'::regclass AND conname='AgentProject_siteProjectId_fkey') THEN
    ALTER TABLE public."AgentProject" ADD CONSTRAINT "AgentProject_siteProjectId_fkey" FOREIGN KEY ("siteProjectId") REFERENCES "Project"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentSchedule"'::regclass AND conname='AgentSchedule_agentId_fkey') THEN
    ALTER TABLE public."AgentSchedule" ADD CONSTRAINT "AgentSchedule_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentSchedule"'::regclass AND conname='AgentSchedule_projectId_fkey') THEN
    ALTER TABLE public."AgentSchedule" ADD CONSTRAINT "AgentSchedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentTask"'::regclass AND conname='AgentTask_ownerAgentId_AgentIdentity_id_fk') THEN
    ALTER TABLE public."AgentTask" ADD CONSTRAINT "AgentTask_ownerAgentId_AgentIdentity_id_fk" FOREIGN KEY ("ownerAgentId") REFERENCES "AgentIdentity"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentTask"'::regclass AND conname='AgentTask_projectId_fkey') THEN
    ALTER TABLE public."AgentTask" ADD CONSTRAINT "AgentTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."AgentTemplateLink"'::regclass AND conname='AgentTemplateLink_agentId_fkey') THEN
    ALTER TABLE public."AgentTemplateLink" ADD CONSTRAINT "AgentTemplateLink_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentIdentity"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserEvent"'::regclass AND conname='BrowserEvent_sessionId_fkey') THEN
    ALTER TABLE public."BrowserEvent" ADD CONSTRAINT "BrowserEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "BrowserSession"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserEvidence"'::regclass AND conname='BrowserEvidence_sessionId_fkey') THEN
    ALTER TABLE public."BrowserEvidence" ADD CONSTRAINT "BrowserEvidence_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "BrowserSession"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserSession"'::regclass AND conname='BrowserSession_project_tenant_fkey') THEN
    ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_project_tenant_fkey" FOREIGN KEY ("projectId", "organizationId") REFERENCES "AgentProject"(id, "organizationId") ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."BrowserSession"'::regclass AND conname='BrowserSession_taskId_fkey') THEN
    ALTER TABLE public."BrowserSession" ADD CONSTRAINT "BrowserSession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."CreditLedger"'::regclass AND conname='CreditLedger_createdBy_fkey') THEN
    ALTER TABLE public."CreditLedger" ADD CONSTRAINT "CreditLedger_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."CreditLedger"'::regclass AND conname='CreditLedger_organizationId_fkey') THEN
    ALTER TABLE public."CreditLedger" ADD CONSTRAINT "CreditLedger_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."EmailVerificationToken"'::regclass AND conname='EmailVerificationToken_userId_fkey') THEN
    ALTER TABLE public."EmailVerificationToken" ADD CONSTRAINT "EmailVerificationToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_organizationId_fkey') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAddress"'::regclass AND conname='MailAddress_userId_fkey') THEN
    ALTER TABLE public."MailAddress" ADD CONSTRAINT "MailAddress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAttachment"'::regclass AND conname='MailAttachment_messageId_fkey') THEN
    ALTER TABLE public."MailAttachment" ADD CONSTRAINT "MailAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAttachment"'::regclass AND conname='MailAttachment_organizationId_fkey') THEN
    ALTER TABLE public."MailAttachment" ADD CONSTRAINT "MailAttachment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailAudit"'::regclass AND conname='MailAudit_organizationId_fkey') THEN
    ALTER TABLE public."MailAudit" ADD CONSTRAINT "MailAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailDraft"'::regclass AND conname='MailDraft_mailAddressId_fkey') THEN
    ALTER TABLE public."MailDraft" ADD CONSTRAINT "MailDraft_mailAddressId_fkey" FOREIGN KEY ("mailAddressId") REFERENCES "MailAddress"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailDraft"'::regclass AND conname='MailDraft_organizationId_fkey') THEN
    ALTER TABLE public."MailDraft" ADD CONSTRAINT "MailDraft_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailDraft"'::regclass AND conname='MailDraft_userId_fkey') THEN
    ALTER TABLE public."MailDraft" ADD CONSTRAINT "MailDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailMessage"'::regclass AND conname='MailMessage_mailAddressId_fkey') THEN
    ALTER TABLE public."MailMessage" ADD CONSTRAINT "MailMessage_mailAddressId_fkey" FOREIGN KEY ("mailAddressId") REFERENCES "MailAddress"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."MailMessage"'::regclass AND conname='MailMessage_organizationId_fkey') THEN
    ALTER TABLE public."MailMessage" ADD CONSTRAINT "MailMessage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."Organization"'::regclass AND conname='Organization_ownerId_fkey') THEN
    ALTER TABLE public."Organization" ADD CONSTRAINT "Organization_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PlatformFlag"'::regclass AND conname='PlatformFlag_updatedBy_fkey') THEN
    ALTER TABLE public."PlatformFlag" ADD CONSTRAINT "PlatformFlag_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."PlatformRole"'::regclass AND conname='PlatformRole_userId_fkey') THEN
    ALTER TABLE public."PlatformRole" ADD CONSTRAINT "PlatformRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ProjectDocument"'::regclass AND conname='ProjectDocument_projectId_fkey') THEN
    ALTER TABLE public."ProjectDocument" ADD CONSTRAINT "ProjectDocument_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AgentProject"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ProjectDocument"'::regclass AND conname='ProjectDocument_project_tenant_fkey') THEN
    ALTER TABLE public."ProjectDocument" ADD CONSTRAINT "ProjectDocument_project_tenant_fkey" FOREIGN KEY ("projectId", "organizationId") REFERENCES "AgentProject"(id, "organizationId") ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."ProjectDocument"'::regclass AND conname='ProjectDocument_taskId_fkey') THEN
    ALTER TABLE public."ProjectDocument" ADD CONSTRAINT "ProjectDocument_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."Session"'::regclass AND conname='Session_userId_fkey') THEN
    ALTER TABLE public."Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioAsset"'::regclass AND conname='StudioAsset_parent_fkey') THEN
    ALTER TABLE public."StudioAsset" ADD CONSTRAINT "StudioAsset_parent_fkey" FOREIGN KEY ("parentAssetId") REFERENCES "StudioAsset"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."StudioAsset"'::regclass AND conname='StudioAsset_project_tenant_fkey') THEN
    ALTER TABLE public."StudioAsset" ADD CONSTRAINT "StudioAsset_project_tenant_fkey" FOREIGN KEY ("projectId", "organizationId") REFERENCES "AgentProject"(id, "organizationId") ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."SupportMessage"'::regclass AND conname='SupportMessage_conversationId_fkey') THEN
    ALTER TABLE public."SupportMessage" ADD CONSTRAINT "SupportMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokConnection"'::regclass AND conname='TikTokConnection_organizationId_fkey') THEN
    ALTER TABLE public."TikTokConnection" ADD CONSTRAINT "TikTokConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokConnection"'::regclass AND conname='TikTokConnection_userId_fkey') THEN
    ALTER TABLE public."TikTokConnection" ADD CONSTRAINT "TikTokConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishEvent"'::regclass AND conname='TikTokPublishEvent_jobId_fkey') THEN
    ALTER TABLE public."TikTokPublishEvent" ADD CONSTRAINT "TikTokPublishEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "TikTokPublishJob"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishEvent"'::regclass AND conname='TikTokPublishEvent_organizationId_fkey') THEN
    ALTER TABLE public."TikTokPublishEvent" ADD CONSTRAINT "TikTokPublishEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishEvent"'::regclass AND conname='TikTokPublishEvent_userId_fkey') THEN
    ALTER TABLE public."TikTokPublishEvent" ADD CONSTRAINT "TikTokPublishEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishJob"'::regclass AND conname='TikTokPublishJob_organizationId_fkey') THEN
    ALTER TABLE public."TikTokPublishJob" ADD CONSTRAINT "TikTokPublishJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokPublishJob"'::regclass AND conname='TikTokPublishJob_userId_fkey') THEN
    ALTER TABLE public."TikTokPublishJob" ADD CONSTRAINT "TikTokPublishJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokUpload"'::regclass AND conname='TikTokUpload_organizationId_fkey') THEN
    ALTER TABLE public."TikTokUpload" ADD CONSTRAINT "TikTokUpload_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."TikTokUpload"'::regclass AND conname='TikTokUpload_userId_fkey') THEN
    ALTER TABLE public."TikTokUpload" ADD CONSTRAINT "TikTokUpload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSecret"'::regclass AND conname='WorkspaceSecret_createdBy_fkey') THEN
    ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSecret"'::regclass AND conname='WorkspaceSecret_organizationId_fkey') THEN
    ALTER TABLE public."WorkspaceSecret" ADD CONSTRAINT "WorkspaceSecret_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSecretSettings"'::regclass AND conname='WorkspaceSecretSettings_organizationId_fkey') THEN
    ALTER TABLE public."WorkspaceSecretSettings" ADD CONSTRAINT "WorkspaceSecretSettings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSkill"'::regclass AND conname='WorkspaceSkill_createdBy_fkey') THEN
    ALTER TABLE public."WorkspaceSkill" ADD CONSTRAINT "WorkspaceSkill_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."WorkspaceSkill"'::regclass AND conname='WorkspaceSkill_organizationId_fkey') THEN
    ALTER TABLE public."WorkspaceSkill" ADD CONSTRAINT "WorkspaceSkill_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."billing_event"'::regclass AND conname='billingevent_workspace_id_fkey') THEN
    ALTER TABLE public."billing_event" ADD CONSTRAINT "billingevent_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."file"'::regclass AND conname='file_uploaded_by_fkey') THEN
    ALTER TABLE public."file" ADD CONSTRAINT "file_uploaded_by_fkey" FOREIGN KEY (uploaded_by) REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."file"'::regclass AND conname='file_workspace_id_fkey') THEN
    ALTER TABLE public."file" ADD CONSTRAINT "file_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."integration_audit"'::regclass AND conname='integrationaudit_user_id_fkey') THEN
    ALTER TABLE public."integration_audit" ADD CONSTRAINT "integrationaudit_user_id_fkey" FOREIGN KEY (user_id) REFERENCES "User"(id) ON DELETE SET NULL;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."integration_audit"'::regclass AND conname='integrationaudit_workspace_id_fkey') THEN
    ALTER TABLE public."integration_audit" ADD CONSTRAINT "integrationaudit_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."integration_connection"'::regclass AND conname='integrationconnection_workspace_id_fkey') THEN
    ALTER TABLE public."integration_connection" ADD CONSTRAINT "integrationconnection_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

DO $align$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public."usage_counter"'::regclass AND conname='usagecounter_workspace_id_fkey') THEN
    ALTER TABLE public."usage_counter" ADD CONSTRAINT "usagecounter_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES "Organization"(id) ON DELETE CASCADE;
  END IF;
END $align$;

CREATE INDEX IF NOT EXISTS "Account_userId_idx" ON public."Account" USING btree ("userId");

CREATE INDEX IF NOT EXISTS "AgentApproval_organizationId_idx" ON public."AgentApproval" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "AgentApproval_status_idx" ON public."AgentApproval" USING btree (status);

CREATE INDEX IF NOT EXISTS "AgentChannel_provider_externalId_idx" ON public."AgentChannel" USING btree (provider, "externalId");

CREATE UNIQUE INDEX IF NOT EXISTS "AgentDecision_approvalId_key" ON public."AgentDecision" USING btree ("approvalId") WHERE ("approvalId" IS NOT NULL);

CREATE INDEX IF NOT EXISTS "AgentDecision_organizationId_idx" ON public."AgentDecision" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "AgentDecision_state_idx" ON public."AgentDecision" USING btree (state);

CREATE INDEX IF NOT EXISTS "AgentDeployment_environment_idx" ON public."AgentDeployment" USING btree (environment);

CREATE INDEX IF NOT EXISTS "AgentDeployment_organizationId_idx" ON public."AgentDeployment" USING btree ("organizationId");

CREATE UNIQUE INDEX IF NOT EXISTS "AgentExecution_idempotencyKey_key" ON public."AgentExecution" USING btree ("idempotencyKey") WHERE ("idempotencyKey" IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS "AgentExecution_one_running_per_task" ON public."AgentExecution" USING btree ("taskId") WHERE ((status)::text = 'running'::text);

CREATE INDEX IF NOT EXISTS "AgentExecution_org_status_idx" ON public."AgentExecution" USING btree ("organizationId", status);

CREATE INDEX IF NOT EXISTS "AgentExecution_organizationId_idx" ON public."AgentExecution" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "AgentExecution_taskId_idx" ON public."AgentExecution" USING btree ("taskId");

CREATE INDEX IF NOT EXISTS "AgentIdentity_keyHash_idx" ON public."AgentIdentity" USING btree ("keyHash");

CREATE INDEX IF NOT EXISTS "AgentIdentity_organizationId_idx" ON public."AgentIdentity" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "AgentIdentity_projectId_idx" ON public."AgentIdentity" USING btree ("projectId");

CREATE INDEX IF NOT EXISTS "AgentLaunchPlan_org_created_idx" ON public."AgentLaunchPlan" USING btree ("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "AgentProject_organizationId_idx" ON public."AgentProject" USING btree ("organizationId");

CREATE UNIQUE INDEX IF NOT EXISTS "AgentProject_organizationId_name_key" ON public."AgentProject" USING btree ("organizationId", name);

CREATE INDEX IF NOT EXISTS "AgentProject_siteProjectId_idx" ON public."AgentProject" USING btree ("siteProjectId");

CREATE INDEX IF NOT EXISTS "AgentSchedule_due_idx" ON public."AgentSchedule" USING btree ("nextRunAt") WHERE enabled;

CREATE INDEX IF NOT EXISTS "AgentSchedule_org_next_idx" ON public."AgentSchedule" USING btree ("organizationId", "nextRunAt");

CREATE INDEX IF NOT EXISTS "AgentSchedule_projectId_idx" ON public."AgentSchedule" USING btree ("projectId");

CREATE INDEX IF NOT EXISTS "AgentTask_organizationId_createdAt_idx" ON public."AgentTask" USING btree ("organizationId", "createdAt" DESC, id DESC);

CREATE INDEX IF NOT EXISTS "AgentTask_organizationId_idx" ON public."AgentTask" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "AgentTask_organizationId_status_idx" ON public."AgentTask" USING btree ("organizationId", status);

CREATE INDEX IF NOT EXISTS "AgentTask_ownerAgentId_idx" ON public."AgentTask" USING btree ("ownerAgentId");

CREATE INDEX IF NOT EXISTS "AgentTask_projectId_idx" ON public."AgentTask" USING btree ("projectId");

CREATE UNIQUE INDEX IF NOT EXISTS "AgentTask_schedule_slot_key" ON public."AgentTask" USING btree ("scheduleId", "scheduledFor");

CREATE INDEX IF NOT EXISTS "AgentTask_status_idx" ON public."AgentTask" USING btree (status);

CREATE INDEX IF NOT EXISTS "AgentTemplateLink_organizationId_idx" ON public."AgentTemplateLink" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "BrowserEvent_org_created_idx" ON public."BrowserEvent" USING btree ("organizationId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "BrowserEvent_session_seq_key" ON public."BrowserEvent" USING btree ("sessionId", seq);

CREATE INDEX IF NOT EXISTS "BrowserEvidence_session_created_idx" ON public."BrowserEvidence" USING btree ("sessionId", "createdAt");

CREATE INDEX IF NOT EXISTS "BrowserSession_org_status_idx" ON public."BrowserSession" USING btree ("organizationId", status, "createdAt");

CREATE INDEX IF NOT EXISTS "Chat_organizationId_deletedAt_idx" ON public."Chat" USING btree ("organizationId", "deletedAt");

CREATE INDEX IF NOT EXISTS "Chat_organizationId_idx" ON public."Chat" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "Chat_userId_idx" ON public."Chat" USING btree ("userId");

CREATE UNIQUE INDEX IF NOT EXISTS "CreditLedger_idempotencyKey_key" ON public."CreditLedger" USING btree ("idempotencyKey");

CREATE INDEX IF NOT EXISTS "CreditLedger_org_createdAt_idx" ON public."CreditLedger" USING btree ("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "Document_embedding_hnsw" ON public."Document" USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS "Document_org_idx" ON public."Document" USING btree ("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "EmailVerificationToken_userId_idx" ON public."EmailVerificationToken" USING btree ("userId");

CREATE UNIQUE INDEX IF NOT EXISTS "InternalExecutionBudget_live_call_idx" ON public."InternalExecutionBudget" USING btree ("liveCallId") WHERE ("liveCallId" IS NOT NULL);

CREATE INDEX IF NOT EXISTS "InternalExecutionBudget_live_deadline_idx" ON public."InternalExecutionBudget" USING btree ("liveDeadlineAt") WHERE (("liveCallId" IS NOT NULL) AND ("liveEndedAt" IS NULL));

CREATE INDEX IF NOT EXISTS "InternalExecutionBudget_month_idx" ON public."InternalExecutionBudget" USING btree (month);

CREATE INDEX IF NOT EXISTS "LaunchTestingClaim_claimedAt_idx" ON public."LaunchTestingClaim" USING btree ("claimedAt");

CREATE INDEX IF NOT EXISTS "MailAddress_organizationId_idx" ON public."MailAddress" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "MailAddress_userId_idx" ON public."MailAddress" USING btree ("userId");

CREATE INDEX IF NOT EXISTS "MailAttachment_message_idx" ON public."MailAttachment" USING btree ("messageId");

CREATE INDEX IF NOT EXISTS "MailAudit_organization_created_idx" ON public."MailAudit" USING btree ("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "MailDraft_owner_idx" ON public."MailDraft" USING btree ("organizationId", "userId", status);

CREATE INDEX IF NOT EXISTS "MailMessage_folder_idx" ON public."MailMessage" USING btree ("organizationId", "mailAddressId", folder, "receivedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "MailMessage_provider_message_key" ON public."MailMessage" USING btree ("organizationId", provider, "providerMessageId") WHERE ("providerMessageId" IS NOT NULL);

CREATE INDEX IF NOT EXISTS "Message_chatId_createdAt_idx" ON public."Message" USING btree ("chatId", "createdAt");

CREATE INDEX IF NOT EXISTS "Message_v2_chatId_createdAt_idx" ON public."Message_v2" USING btree ("chatId", "createdAt");

CREATE INDEX IF NOT EXISTS "Message_v2_chatId_idx" ON public."Message_v2" USING btree ("chatId");

CREATE UNIQUE INDEX IF NOT EXISTS "Organization_slug_unique" ON public."Organization" USING btree (slug) WHERE (slug IS NOT NULL);

CREATE INDEX IF NOT EXISTS "PhoneOtp_phone_created_idx" ON public."PhoneOtp" USING btree (phone, created_at DESC);

CREATE INDEX IF NOT EXISTS "PlatformAuditLog_created_idx" ON public."PlatformAuditLog" USING btree ("createdAt");

CREATE INDEX IF NOT EXISTS "PlatformFlag_updatedAt_idx" ON public."PlatformFlag" USING btree ("updatedAt");

CREATE INDEX IF NOT EXISTS "ProjectDocument_org_project_created_idx" ON public."ProjectDocument" USING btree ("organizationId", "projectId", "createdAt" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectDocument_taskId_key" ON public."ProjectDocument" USING btree ("taskId") WHERE ("taskId" IS NOT NULL);

CREATE INDEX IF NOT EXISTS "ReferralInvite_inviter_created_idx" ON public."ReferralInvite" USING btree ("inviterUserId", "createdAt");

CREATE INDEX IF NOT EXISTS "RewardLedger_referredUserId_idx" ON public."RewardLedger" USING btree ("referredUserId");

CREATE INDEX IF NOT EXISTS "RewardLedger_userId_createdAt_idx" ON public."RewardLedger" USING btree ("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "SchedulerRun_startedAt_idx" ON public."SchedulerRun" USING btree ("startedAt");

CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON public."Session" USING btree ("userId");

CREATE INDEX IF NOT EXISTS "StudioAsset_org_created_idx" ON public."StudioAsset" USING btree ("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "StudioAsset_project_idx" ON public."StudioAsset" USING btree ("projectId");

CREATE UNIQUE INDEX IF NOT EXISTS "StudioSpendApproval_org_idempotency_key" ON public."StudioSpendApproval" USING btree ("organizationId", "idempotencyKey");

CREATE INDEX IF NOT EXISTS "StudioSpendApproval_org_status_idx" ON public."StudioSpendApproval" USING btree ("organizationId", status, "createdAt");

CREATE INDEX IF NOT EXISTS support_message_conversation ON public."SupportMessage" USING btree ("conversationId", "createdAt" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS support_message_external_id ON public."SupportMessage" USING btree ("messageId") WHERE ("messageId" IS NOT NULL);

CREATE INDEX IF NOT EXISTS support_message_outbound_month ON public."SupportMessage" USING btree (direction, "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "TikTokConnection_organization_idx" ON public."TikTokConnection" USING btree ("organizationId");

CREATE INDEX IF NOT EXISTS "TikTokPublishEvent_job_idx" ON public."TikTokPublishEvent" USING btree ("jobId", "createdAt");

CREATE INDEX IF NOT EXISTS "TikTokPublishJob_due_idx" ON public."TikTokPublishJob" USING btree ("organizationId", status, "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "TikTokPublishJob_org_jobkey_key" ON public."TikTokPublishJob" USING btree ("organizationId", "jobKey");

CREATE INDEX IF NOT EXISTS "TikTokUpload_owner_created_idx" ON public."TikTokUpload" USING btree ("organizationId", "userId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "User_email_lower_key" ON public."User" USING btree (lower((email)::text));

CREATE INDEX IF NOT EXISTS "WebhookRateBucket_expiresAt_idx" ON public."WebhookRateBucket" USING btree ("expiresAt");

CREATE INDEX IF NOT EXISTS agent_memory_org_idx ON public.agent_memory USING btree (organization_id, importance DESC);

CREATE UNIQUE INDEX IF NOT EXISTS billingevent_external_unique ON public.billing_event USING btree (provider, external_id) WHERE (external_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS billingevent_ws_idx ON public.billing_event USING btree (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS file_ws_idx ON public.file USING btree (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS integrationaudit_ws_idx ON public.integration_audit USING btree (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS integration_connection_provider_idx ON public.integration_connection USING btree (provider);

CREATE INDEX IF NOT EXISTS integration_connection_status_idx ON public.integration_connection USING btree (workspace_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS integration_connection_workspace_provider_key ON public.integration_connection USING btree (workspace_id, provider);

CREATE UNIQUE INDEX IF NOT EXISTS lead_org_external_key_idx ON public.lead USING btree (organization_id, external_key);

CREATE INDEX IF NOT EXISTS lead_org_status_idx ON public.lead USING btree (organization_id, status);

CREATE INDEX IF NOT EXISTS mcp_api_key_org_idx ON public.mcp_api_key USING btree (organization_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS publish_post_external_idx ON public.publish_post USING btree (organization_id, external_id) WHERE (external_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS publish_post_org_idx ON public.publish_post USING btree (organization_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS token_grants_org_grant_key_uniq ON public.token_grants USING btree (organization_id, grant_key);

CREATE INDEX IF NOT EXISTS token_grants_org_idx ON public.token_grants USING btree (organization_id);

CREATE INDEX IF NOT EXISTS usage_counter_metric_idx ON public.usage_counter USING btree (workspace_id, metric, period_start DESC);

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

REVOKE ALL ON FUNCTION public."app_tenant_subject"() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public."app_tenant_subject"() TO zooka_runtime, zooka_app;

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

REVOKE ALL ON FUNCTION public."app_is_member"(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public."app_is_member"(uuid) TO zooka_runtime, zooka_app;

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

REVOKE ALL ON FUNCTION public."app_is_org_member"(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public."app_is_org_member"(text) TO zooka_runtime, zooka_app;

CREATE OR REPLACE FUNCTION public.app_is_owner(ws uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from "OrganizationMember" m
    where m."organizationId" = ws and m."userId" = auth.uid() and m.role in ('owner','admin')
  );
$function$;

REVOKE ALL ON FUNCTION public."app_is_owner"(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public."app_is_owner"(uuid) TO zooka_runtime, zooka_app;

CREATE OR REPLACE FUNCTION public."GrowthAudit_no_mutation"()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'GrowthAudit is append-only';
END;
$function$;

REVOKE ALL ON FUNCTION public."GrowthAudit_no_mutation"() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public."GrowthAudit_no_mutation"() TO zooka_runtime, zooka_app;

CREATE OR REPLACE FUNCTION public.match_documents(p_organization_id uuid, p_embedding vector, p_match_count integer DEFAULT 8, p_min_similarity double precision DEFAULT 0.7)
 RETURNS TABLE(id uuid, title text, content text, similarity double precision)
 LANGUAGE sql
 STABLE
AS $function$
  select d.id, d.title, d.content,
         1 - (d.embedding <=> p_embedding) as similarity
  from "Document" d
  where d."organizationId" = p_organization_id
    and d.embedding is not null
    and 1 - (d.embedding <=> p_embedding) >= p_min_similarity
  order by d.embedding <=> p_embedding
  limit p_match_count;
$function$;

REVOKE ALL ON FUNCTION public."match_documents"(uuid, vector, integer, double precision) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public."match_documents"(uuid, vector, integer, double precision) TO zooka_runtime, zooka_app;

ALTER TABLE public."Account" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Account" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Affiliate" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Affiliate" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentApproval" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentApproval" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentApproval" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentChannel" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentChannel" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentDecision" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentDecision" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentDecision" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentDeployment" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentDeployment" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentDeployment" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentExecution" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentExecution" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentExportReplay" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentExportReplay" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentIdentity" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentIdentity" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentIdentity" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentLaunchPlan" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentLaunchPlan" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentMessage" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentMessage" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentProject" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentProject" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentSchedule" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentSchedule" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentTask" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentTask" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentTask" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."AgentTemplateLink" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."AgentTemplateLink" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Base44AgentSession" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Base44AgentSession" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."BlogPost" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BlogPost" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."BrowserEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BrowserEvent" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."BrowserEvidence" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BrowserEvidence" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."BrowserSession" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BrowserSession" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Chat" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Chat" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."CreditLedger" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."CreditLedger" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Document" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Document" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."EmailSuppression" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."EmailSuppression" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."EmailVerificationToken" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."EmailVerificationToken" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."GoogleDriveConnection" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."GoogleDriveConnection" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."GrowthAudit" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."GrowthAudit" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."GrowthSettings" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."GrowthSettings" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."GuestUsage" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."GuestUsage" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."InternalExecutionBudget" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."InternalExecutionBudget" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Invitation" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Invitation" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."LaunchTestingClaim" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."LaunchTestingClaim" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."MailAddress" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."MailAddress" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."MailAttachment" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."MailAttachment" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."MailAudit" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."MailAudit" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."MailDraft" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."MailDraft" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."MailMessage" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."MailMessage" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."MediaJob" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."MediaJob" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Message" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Message" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Message_v2" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Message_v2" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."N8nConnection" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."N8nConnection" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."OAuthConnection" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."OAuthConnection" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Organization" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Organization" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."OrganizationMember" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."OrganizationMember" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."PasswordResetToken" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."PasswordResetToken" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."PhoneOtp" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."PhoneOtp" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."PlatformAuditLog" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."PlatformAuditLog" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."PlatformFlag" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."PlatformFlag" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."PlatformRole" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."PlatformRole" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Project" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Project" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."ProjectDocument" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."ProjectDocument" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."ReferralEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."ReferralEvent" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."ReferralInvite" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."ReferralInvite" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."ReferralProfile" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."ReferralProfile" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."RewardLedger" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."RewardLedger" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."SchedulerRun" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."SchedulerRun" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Session" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Session" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Stream" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Stream" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."StudioAsset" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."StudioAsset" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."StudioProject" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."StudioProject" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."StudioSpendApproval" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."StudioSpendApproval" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Subscription" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Subscription" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Suggestion" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Suggestion" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."SupportConversation" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."SupportConversation" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."SupportMessage" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."SupportMessage" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."TikTokConnection" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."TikTokConnection" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."TikTokPublishEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."TikTokPublishEvent" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."TikTokPublishJob" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."TikTokPublishJob" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."TikTokUpload" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."TikTokUpload" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."UsageEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."UsageEvent" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."User" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."VerificationToken" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."VerificationToken" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Vote" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Vote" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."Vote_v2" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."Vote_v2" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."WebhookEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."WebhookEvent" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."WebhookRateBucket" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."WebhookRateBucket" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."WorkspaceSecret" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."WorkspaceSecret" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."WorkspaceSecretSettings" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."WorkspaceSecretSettings" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."WorkspaceSkill" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."WorkspaceSkill" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."_selfhost_migrations" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."_selfhost_migrations" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."agent_memory" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."agent_memory" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."billing_event" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."billing_event" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."creative_credits" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."creative_credits" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."creative_usage" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."creative_usage" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."file" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."file" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."integration_audit" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."integration_audit" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."integration_connection" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."integration_connection" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."lead" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."lead" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."mcp_api_key" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."mcp_api_key" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."price_snapshot" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."price_snapshot" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."publish_post" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."publish_post" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."token_grants" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."token_grants" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."token_wallets" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."token_wallets" FROM PUBLIC, anon, authenticated;

ALTER TABLE public."usage_counter" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."usage_counter" FROM PUBLIC, anon, authenticated;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Affiliate' AND policyname='affiliate_reference_read') THEN
  CREATE POLICY "affiliate_reference_read" ON public."Affiliate" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (true);
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentApproval' AND policyname='AgentApproval_tenant_isolation') THEN
  CREATE POLICY "AgentApproval_tenant_isolation" ON public."AgentApproval" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentChannel' AND policyname='AgentChannel_tenant_isolation') THEN
  CREATE POLICY "AgentChannel_tenant_isolation" ON public."AgentChannel" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentDecision' AND policyname='AgentDecision_tenant_isolation') THEN
  CREATE POLICY "AgentDecision_tenant_isolation" ON public."AgentDecision" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentDeployment' AND policyname='AgentDeployment_tenant_isolation') THEN
  CREATE POLICY "AgentDeployment_tenant_isolation" ON public."AgentDeployment" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentExecution' AND policyname='AgentExecution_tenant_isolation') THEN
  CREATE POLICY "AgentExecution_tenant_isolation" ON public."AgentExecution" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentExportReplay' AND policyname='agent_export_replay_owner') THEN
  CREATE POLICY "agent_export_replay_owner" ON public."AgentExportReplay" AS PERMISSIVE FOR ALL TO "zooka_app","zooka_runtime" USING ((("organizationId" = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid) AND ("userId" = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))) WITH CHECK ((("organizationId" = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid) AND ("userId" = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentIdentity' AND policyname='AgentIdentity_tenant_isolation') THEN
  CREATE POLICY "AgentIdentity_tenant_isolation" ON public."AgentIdentity" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentLaunchPlan' AND policyname='AgentLaunchPlan_tenant_isolation') THEN
  CREATE POLICY "AgentLaunchPlan_tenant_isolation" ON public."AgentLaunchPlan" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentMessage' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."AgentMessage" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentProject' AND policyname='AgentProject_tenant_isolation') THEN
  CREATE POLICY "AgentProject_tenant_isolation" ON public."AgentProject" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentSchedule' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."AgentSchedule" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTask' AND policyname='AgentTask_tenant_isolation') THEN
  CREATE POLICY "AgentTask_tenant_isolation" ON public."AgentTask" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='AgentTemplateLink' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."AgentTemplateLink" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Base44AgentSession' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."Base44AgentSession" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BlogPost' AND policyname='public_read') THEN
  CREATE POLICY "public_read" ON public."BlogPost" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (true);
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BrowserEvent' AND policyname='BrowserEvent_tenant_isolation') THEN
  CREATE POLICY "BrowserEvent_tenant_isolation" ON public."BrowserEvent" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BrowserEvidence' AND policyname='BrowserEvidence_tenant_isolation') THEN
  CREATE POLICY "BrowserEvidence_tenant_isolation" ON public."BrowserEvidence" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='BrowserSession' AND policyname='BrowserSession_tenant_isolation') THEN
  CREATE POLICY "BrowserSession_tenant_isolation" ON public."BrowserSession" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Chat' AND policyname='Chat_member_read') THEN
  CREATE POLICY "Chat_member_read" ON public."Chat" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Chat' AND policyname='Chat_member_write') THEN
  CREATE POLICY "Chat_member_write" ON public."Chat" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member("organizationId")) WITH CHECK (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Chat' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."Chat" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Document' AND policyname='Document_member_read') THEN
  CREATE POLICY "Document_member_read" ON public."Document" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Document' AND policyname='Document_member_write') THEN
  CREATE POLICY "Document_member_write" ON public."Document" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member("organizationId")) WITH CHECK (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Document' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."Document" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GoogleDriveConnection' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."GoogleDriveConnection" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='InternalExecutionBudget' AND policyname='internal_budget_finance') THEN
  CREATE POLICY "internal_budget_finance" ON public."InternalExecutionBudget" AS PERMISSIVE FOR ALL TO "zooka_finance" USING (true) WITH CHECK (true);
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Invitation' AND policyname='Invitation_member_read') THEN
  CREATE POLICY "Invitation_member_read" ON public."Invitation" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Invitation' AND policyname='Invitation_member_write') THEN
  CREATE POLICY "Invitation_member_write" ON public."Invitation" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member("organizationId")) WITH CHECK (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Invitation' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."Invitation" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((((("organizationId")::text = current_setting('app.organization_id'::text, true)) OR ((email)::text = (( SELECT u.email
   FROM "User" u
  WHERE (u.id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)))::text)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAddress' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."MailAddress" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("organizationId")::text = current_setting('app.organization_id'::text, true))) WITH CHECK ((("organizationId")::text = current_setting('app.organization_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAttachment' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."MailAttachment" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("organizationId")::text = current_setting('app.organization_id'::text, true))) WITH CHECK ((("organizationId")::text = current_setting('app.organization_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailAudit' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."MailAudit" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("organizationId")::text = current_setting('app.organization_id'::text, true))) WITH CHECK ((("organizationId")::text = current_setting('app.organization_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailDraft' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."MailDraft" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("organizationId")::text = current_setting('app.organization_id'::text, true))) WITH CHECK ((("organizationId")::text = current_setting('app.organization_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MailMessage' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."MailMessage" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("organizationId")::text = current_setting('app.organization_id'::text, true))) WITH CHECK ((("organizationId")::text = current_setting('app.organization_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='MediaJob' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."MediaJob" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Message' AND policyname='tenant_isolation_via_chat') THEN
  CREATE POLICY "tenant_isolation_via_chat" ON public."Message" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Message_v2' AND policyname='Message_v2_member_read') THEN
  CREATE POLICY "Message_v2_member_read" ON public."Message_v2" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING ((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message_v2"."chatId") AND app_is_member(c."organizationId")))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Message_v2' AND policyname='Message_v2_member_write') THEN
  CREATE POLICY "Message_v2_member_write" ON public."Message_v2" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message_v2"."chatId") AND app_is_member(c."organizationId"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message_v2"."chatId") AND app_is_member(c."organizationId")))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Message_v2' AND policyname='tenant_isolation_via_chat') THEN
  CREATE POLICY "tenant_isolation_via_chat" ON public."Message_v2" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message_v2"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Message_v2"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='N8nConnection' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."N8nConnection" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='OAuthConnection' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."OAuthConnection" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Organization' AND policyname='Organization_member_read') THEN
  CREATE POLICY "Organization_member_read" ON public."Organization" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member(id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Organization' AND policyname='organization_member_read') THEN
  CREATE POLICY "organization_member_read" ON public."Organization" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (((((id)::text = current_setting('app.organization_id'::text, true)) OR (EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."organizationId" = "Organization".id) AND ((m."userId")::text = current_setting('app.user_id'::text, true)))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Organization' AND policyname='organization_owner_update') THEN
  CREATE POLICY "organization_owner_update" ON public."Organization" AS PERMISSIVE FOR UPDATE TO "zooka_runtime" USING ((EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."organizationId" = "Organization".id) AND ((m."userId")::text = current_setting('app.user_id'::text, true)) AND ((m.role)::text = 'owner'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."organizationId" = "Organization".id) AND ((m."userId")::text = current_setting('app.user_id'::text, true)) AND ((m.role)::text = 'owner'::text)))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='OrganizationMember' AND policyname='OrganizationMember_self_read') THEN
  CREATE POLICY "OrganizationMember_self_read" ON public."OrganizationMember" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='OrganizationMember' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."OrganizationMember" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((((("organizationId")::text = current_setting('app.organization_id'::text, true)) OR (("userId")::text = current_setting('app.user_id'::text, true))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Project' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."Project" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ProjectDocument' AND policyname='ProjectDocument_tenant_isolation') THEN
  CREATE POLICY "ProjectDocument_tenant_isolation" ON public."ProjectDocument" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ReferralEvent' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."ReferralEvent" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='RewardLedger' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."RewardLedger" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("organizationId")::text = current_setting('app.organization_id'::text, true))) WITH CHECK ((("organizationId")::text = current_setting('app.organization_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Stream' AND policyname='tenant_isolation_via_chat') THEN
  CREATE POLICY "tenant_isolation_via_chat" ON public."Stream" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Stream"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Stream"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StudioAsset' AND policyname='StudioAsset_tenant_read') THEN
  CREATE POLICY "StudioAsset_tenant_read" ON public."StudioAsset" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StudioProject' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."StudioProject" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StudioSpendApproval' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."StudioSpendApproval" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Subscription' AND policyname='Subscription_member_read') THEN
  CREATE POLICY "Subscription_member_read" ON public."Subscription" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Subscription' AND policyname='Subscription_member_write') THEN
  CREATE POLICY "Subscription_member_write" ON public."Subscription" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member("organizationId")) WITH CHECK (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Subscription' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."Subscription" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Suggestion' AND policyname='user_isolation') THEN
  CREATE POLICY "user_isolation" ON public."Suggestion" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING ((("userId")::text = current_setting('app.user_id'::text, true))) WITH CHECK ((("userId")::text = current_setting('app.user_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokConnection' AND policyname='TikTokConnection_tenant') THEN
  CREATE POLICY "TikTokConnection_tenant" ON public."TikTokConnection" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokPublishEvent' AND policyname='TikTokPublishEvent_tenant') THEN
  CREATE POLICY "TikTokPublishEvent_tenant" ON public."TikTokPublishEvent" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokPublishJob' AND policyname='TikTokPublishJob_tenant') THEN
  CREATE POLICY "TikTokPublishJob_tenant" ON public."TikTokPublishJob" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='TikTokUpload' AND policyname='TikTokUpload_tenant') THEN
  CREATE POLICY "TikTokUpload_tenant" ON public."TikTokUpload" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='UsageEvent' AND policyname='UsageEvent_member_read') THEN
  CREATE POLICY "UsageEvent_member_read" ON public."UsageEvent" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='UsageEvent' AND policyname='UsageEvent_member_write') THEN
  CREATE POLICY "UsageEvent_member_write" ON public."UsageEvent" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member("organizationId")) WITH CHECK (app_is_member("organizationId"));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='UsageEvent' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."UsageEvent" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='User_self_read') THEN
  CREATE POLICY "User_self_read" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING ((id = auth.uid()));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='User_self_update') THEN
  CREATE POLICY "User_self_update" ON public."User" AS PERMISSIVE FOR UPDATE TO "zooka_runtime" USING ((id = auth.uid())) WITH CHECK ((id = auth.uid()));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='user_self_read') THEN
  CREATE POLICY "user_self_read" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (((id)::text = current_setting('app.user_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='user_self_update') THEN
  CREATE POLICY "user_self_update" ON public."User" AS PERMISSIVE FOR UPDATE TO "zooka_runtime" USING (((id)::text = current_setting('app.user_id'::text, true))) WITH CHECK (((id)::text = current_setting('app.user_id'::text, true)));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='User' AND policyname='user_workspace_read') THEN
  CREATE POLICY "user_workspace_read" ON public."User" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "OrganizationMember" m
  WHERE ((m."userId" = "User".id) AND ((m."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Vote' AND policyname='tenant_isolation_via_chat') THEN
  CREATE POLICY "tenant_isolation_via_chat" ON public."Vote" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Vote"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Vote"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Vote_v2' AND policyname='tenant_isolation_via_chat') THEN
  CREATE POLICY "tenant_isolation_via_chat" ON public."Vote_v2" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Vote_v2"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "Chat" c
  WHERE ((c.id = "Vote_v2"."chatId") AND ((c."organizationId")::text = current_setting('app.organization_id'::text, true))))) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WorkspaceSecret' AND policyname='WorkspaceSecret_tenant_isolation') THEN
  CREATE POLICY "WorkspaceSecret_tenant_isolation" ON public."WorkspaceSecret" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WorkspaceSecretSettings' AND policyname='WorkspaceSecretSettings_tenant_isolation') THEN
  CREATE POLICY "WorkspaceSecretSettings_tenant_isolation" ON public."WorkspaceSecretSettings" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='WorkspaceSkill' AND policyname='WorkspaceSkill_tenant_isolation') THEN
  CREATE POLICY "WorkspaceSkill_tenant_isolation" ON public."WorkspaceSkill" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((("organizationId")::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_memory' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."agent_memory" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='billing_event' AND policyname='billing_event_member_read') THEN
  CREATE POLICY "billing_event_member_read" ON public."billing_event" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='billing_event' AND policyname='billing_event_member_write') THEN
  CREATE POLICY "billing_event_member_write" ON public."billing_event" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='creative_credits' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."creative_credits" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='creative_usage' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."creative_usage" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='file' AND policyname='file_member_read') THEN
  CREATE POLICY "file_member_read" ON public."file" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='file' AND policyname='file_member_write') THEN
  CREATE POLICY "file_member_write" ON public."file" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_audit' AND policyname='integration_audit_member_read') THEN
  CREATE POLICY "integration_audit_member_read" ON public."integration_audit" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_audit' AND policyname='integration_audit_member_write') THEN
  CREATE POLICY "integration_audit_member_write" ON public."integration_audit" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_connection' AND policyname='integration_connection_member_read') THEN
  CREATE POLICY "integration_connection_member_read" ON public."integration_connection" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_connection' AND policyname='integration_connection_member_write') THEN
  CREATE POLICY "integration_connection_member_write" ON public."integration_connection" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='integration_connection' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."integration_connection" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING ((((workspace_id)::text = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='mcp_api_key' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."mcp_api_key" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='publish_post' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."publish_post" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_grants' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."token_grants" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='token_wallets' AND policyname='tenant_isolation') THEN
  CREATE POLICY "tenant_isolation" ON public."token_wallets" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)))) WITH CHECK (((organization_id = current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true)) AND app_is_org_member(current_setting('app.organization_id'::text, true))));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='usage_counter' AND policyname='usage_counter_member_read') THEN
  CREATE POLICY "usage_counter_member_read" ON public."usage_counter" AS PERMISSIVE FOR SELECT TO "zooka_runtime" USING (app_is_member(workspace_id));
 END IF;
END $align$;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='usage_counter' AND policyname='usage_counter_member_write') THEN
  CREATE POLICY "usage_counter_member_write" ON public."usage_counter" AS PERMISSIVE FOR ALL TO "zooka_runtime" USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
 END IF;
END $align$;

GRANT SELECT ON TABLE public."Affiliate" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentApproval" TO "zooka_app";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentApproval" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentChannel" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDecision" TO "zooka_app";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDecision" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDeployment" TO "zooka_app";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentDeployment" TO "zooka_runtime";

GRANT INSERT, SELECT, UPDATE ON TABLE public."AgentExecution" TO "zooka_runtime";

GRANT INSERT, SELECT ON TABLE public."AgentExportReplay" TO "zooka_app";

GRANT INSERT, SELECT ON TABLE public."AgentExportReplay" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentIdentity" TO "zooka_app";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentIdentity" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentLaunchPlan" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentMessage" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentProject" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentSchedule" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentTask" TO "zooka_app";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentTask" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."AgentTemplateLink" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Base44AgentSession" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BlogPost" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserEvent" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserEvidence" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."BrowserSession" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Chat" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Document" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."GoogleDriveConnection" TO "zooka_runtime";

GRANT INSERT, SELECT ON TABLE public."InternalExecutionBudget" TO "zooka_finance";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Invitation" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailAddress" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailAttachment" TO "zooka_runtime";

GRANT INSERT, SELECT, UPDATE ON TABLE public."MailAudit" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailDraft" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MailMessage" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."MediaJob" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Message" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Message_v2" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."N8nConnection" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."OAuthConnection" TO "zooka_runtime";

GRANT SELECT, UPDATE ON TABLE public."Organization" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."OrganizationMember" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Project" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."ProjectDocument" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."ReferralEvent" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Stream" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioAsset" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioProject" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."StudioSpendApproval" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Subscription" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Suggestion" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokConnection" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokPublishEvent" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokPublishJob" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."TikTokUpload" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."UsageEvent" TO "zooka_runtime";

GRANT SELECT, UPDATE ON TABLE public."User" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Vote" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."Vote_v2" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSecret" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSecretSettings" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."WorkspaceSkill" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."agent_memory" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."creative_credits" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."creative_usage" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."integration_connection" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."mcp_api_key" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."publish_post" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."token_grants" TO "zooka_runtime";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE public."token_wallets" TO "zooka_runtime";

-- Candidate pending/0058 retains execution audit evidence; correct live grant drift.
REVOKE DELETE ON TABLE public."AgentExecution" FROM zooka_runtime;

GRANT USAGE, SELECT ON SEQUENCE public."agent_memory_id_seq" TO zooka_runtime;

GRANT USAGE, SELECT ON SEQUENCE public."creative_usage_id_seq" TO zooka_runtime;

GRANT USAGE, SELECT ON SEQUENCE public."token_grants_id_seq" TO zooka_runtime;

DO $align$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public."GrowthAudit"'::regclass AND tgname='GrowthAudit_block_update') THEN
  CREATE TRIGGER "GrowthAudit_block_update" BEFORE DELETE OR UPDATE ON public."GrowthAudit" FOR EACH ROW EXECUTE FUNCTION "GrowthAudit_no_mutation"();
 END IF;
END $align$;

DO $align$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relowner=to_regrole('zooka_runtime')) OR has_schema_privilege('zooka_runtime','public','CREATE') THEN
  RAISE EXCEPTION 'Runtime role owns schema objects or can create them';
 END IF;
END $align$;
COMMIT;
