-- Production audit 2026-11-30: foreign keys without a supporting index.
-- Execute each statement separately in autocommit, never in a transaction.
-- Production-only: some tables and columns do not exist on self-hosted schemas.
-- After an interrupted build, the preflight refuses invalid indexes. Stop and seek
-- a separately approved operator repair; this migration never removes indexes.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentApproval_taskId_fk_idx" ON public."AgentApproval" ("taskId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentApproval_requestedBy_fk_idx" ON public."AgentApproval" ("requestedBy");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentChannel_createdBy_fk_idx" ON public."AgentChannel" ("createdBy");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentDecision_taskId_fk_idx" ON public."AgentDecision" ("taskId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentDecision_agentId_fk_idx" ON public."AgentDecision" ("agentId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentDeployment_agentId_fk_idx" ON public."AgentDeployment" ("agentId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentExecution_agentId_fk_idx" ON public."AgentExecution" ("agentId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentMessage_organizationId_fk_idx" ON public."AgentMessage" ("organizationId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AgentSchedule_agentId_fk_idx" ON public."AgentSchedule" ("agentId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "BrowserSession_project_org_fk_idx" ON public."BrowserSession" ("projectId", "organizationId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "BrowserSession_taskId_fk_idx" ON public."BrowserSession" ("taskId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Document_userId_fk_idx" ON public."Document" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Invitation_invitedBy_fk_idx" ON public."Invitation" ("invitedBy");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MailAttachment_organizationId_fk_idx" ON public."MailAttachment" ("organizationId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MailDraft_mailAddressId_fk_idx" ON public."MailDraft" ("mailAddressId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MailDraft_userId_fk_idx" ON public."MailDraft" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MailMessage_mailAddressId_fk_idx" ON public."MailMessage" ("mailAddressId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Organization_ownerId_fk_idx" ON public."Organization" ("ownerId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PasswordResetToken_userId_fk_idx" ON public."PasswordResetToken" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProjectDocument_projectId_fk_idx" ON public."ProjectDocument" ("projectId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Stream_chatId_fk_idx" ON public."Stream" ("chatId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StudioAsset_project_org_fk_idx" ON public."StudioAsset" ("projectId", "organizationId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StudioAsset_parentAssetId_fk_idx" ON public."StudioAsset" ("parentAssetId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Suggestion_userId_fk_idx" ON public."Suggestion" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Suggestion_document_fk_idx" ON public."Suggestion" ("documentId", "documentCreatedAt");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TikTokConnection_userId_fk_idx" ON public."TikTokConnection" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TikTokPublishEvent_userId_fk_idx" ON public."TikTokPublishEvent" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TikTokPublishEvent_organizationId_fk_idx" ON public."TikTokPublishEvent" ("organizationId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TikTokPublishJob_userId_fk_idx" ON public."TikTokPublishJob" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TikTokUpload_userId_fk_idx" ON public."TikTokUpload" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "UsageEvent_userId_fk_idx" ON public."UsageEvent" ("userId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Vote_v2_messageId_fk_idx" ON public."Vote_v2" ("messageId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Vote_messageId_fk_idx" ON public."Vote" ("messageId");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WorkspaceSecret_createdBy_fk_idx" ON public."WorkspaceSecret" ("createdBy");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WorkspaceSkill_createdBy_fk_idx" ON public."WorkspaceSkill" ("createdBy");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "file_uploaded_by_fk_idx" ON public."file" ("uploaded_by");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "integration_audit_user_id_fk_idx" ON public."integration_audit" ("user_id");
