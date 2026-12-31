-- Keep the full authenticated creator for personal connector execution.
-- Additive and re-applicable. Existing labels and payloads are not reliable
-- identity evidence, so legacy tasks/schedules deliberately remain NULL.
-- No account, token, membership, grant or approval is copied or reassigned.

ALTER TABLE "AgentTask" ADD COLUMN IF NOT EXISTS "actorUserId" uuid;
ALTER TABLE "AgentSchedule" ADD COLUMN IF NOT EXISTS "actorUserId" uuid;
ALTER TABLE "AgentTask" ADD COLUMN IF NOT EXISTS "agentUsageReservationId" uuid;
ALTER TABLE "AgentTask" ADD COLUMN IF NOT EXISTS "agentUsageReleaseRequested" boolean NOT NULL DEFAULT false;
ALTER TABLE "WorkspaceSecret" ADD COLUMN IF NOT EXISTS "lastModifiedBy" uuid;
COMMENT ON COLUMN "WorkspaceSecret"."lastModifiedBy" IS
  'Authenticated writer of the current value; NULL legacy values need explicit re-save before a personal probe. Never backfill from createdBy or timestamps.';

CREATE INDEX IF NOT EXISTS "AgentTask_agentUsageReservationId_idx"
  ON "AgentTask" ("agentUsageReservationId") WHERE "agentUsageReservationId" IS NOT NULL;

COMMENT ON COLUMN "AgentTask"."actorUserId" IS
  'Authenticated full user id captured by trusted task creation; NULL legacy tasks cannot use personal credentials.';
COMMENT ON COLUMN "AgentSchedule"."actorUserId" IS
  'Authenticated full creator copied to materialised tasks; never inferred from createdBy or template content.';

-- Restrictive policies intersect all existing workspace policies. They cannot
-- accidentally widen access even where older permissive policies coexist.
-- Only explicitly internal tools may remain actorless; ambiguous legacy rows
-- and every external-account task fail closed. Dispatch resolves identity-only
-- metadata through the existing service channel, then returns to actor scope.
ALTER TABLE "AgentTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgentTask" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "AgentTask_personal_actor" ON "AgentTask";
CREATE POLICY "AgentTask_personal_actor" ON "AgentTask" AS RESTRICTIVE FOR ALL
USING (
  ("actorUserId"::text = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM "OrganizationMember" m
      WHERE m."organizationId"::text = "AgentTask"."organizationId"
        AND m."userId" = "AgentTask"."actorUserId"))
  OR ("actorUserId" IS NULL AND payload->>'tool' IN (
    'workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle',
    'studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render',
    'studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit'
  ))
)
WITH CHECK (
  ("actorUserId"::text = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM "OrganizationMember" m
      WHERE m."organizationId"::text = "AgentTask"."organizationId"
        AND m."userId" = "AgentTask"."actorUserId"))
  OR ("actorUserId" IS NULL AND payload->>'tool' IN (
    'workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle',
    'studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render',
    'studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit'
  ))
);

ALTER TABLE "AgentSchedule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgentSchedule" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "AgentSchedule_personal_actor" ON "AgentSchedule";
CREATE POLICY "AgentSchedule_personal_actor" ON "AgentSchedule" AS RESTRICTIVE FOR ALL
USING (
  ("actorUserId"::text = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM "OrganizationMember" m
      WHERE m."organizationId"::text = "AgentSchedule"."organizationId"
        AND m."userId" = "AgentSchedule"."actorUserId"))
  OR ("actorUserId" IS NULL AND tool IN (
    'workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle',
    'studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render',
    'studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit'
  ))
)
WITH CHECK (
  ("actorUserId"::text = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM "OrganizationMember" m
      WHERE m."organizationId"::text = "AgentSchedule"."organizationId"
        AND m."userId" = "AgentSchedule"."actorUserId"))
  OR ("actorUserId" IS NULL AND tool IN (
    'workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle',
    'studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render',
    'studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit'
  ))
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['AgentExecution','AgentApproval','AgentDecision'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS personal_task_visibility ON %I', table_name);
    EXECUTE format(
      'CREATE POLICY personal_task_visibility ON %I AS RESTRICTIVE FOR ALL
       USING ("taskId" IS NULL OR EXISTS (SELECT 1 FROM "AgentTask" t
         WHERE t.id = %I."taskId" AND t."organizationId" = %I."organizationId"))
       WITH CHECK ("taskId" IS NULL OR EXISTS (SELECT 1 FROM "AgentTask" t
         WHERE t.id = %I."taskId" AND t."organizationId" = %I."organizationId"))',
      table_name, table_name, table_name, table_name, table_name
    );
  END LOOP;
END $$;
