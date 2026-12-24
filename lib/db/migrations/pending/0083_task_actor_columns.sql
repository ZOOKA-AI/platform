-- Task actor identity, step 1 of 3 (expand only). Additive and re-applicable.
-- No code reads or writes these columns yet, and no RLS policy changes here.
-- Legacy rows stay NULL (workspace/service work); never backfill from audit text.
-- Apply before deploying any code that declares these columns in the Drizzle schema.
ALTER TABLE public."AgentTask" ADD COLUMN IF NOT EXISTS "actorUserId" uuid;
ALTER TABLE public."AgentTask" ADD COLUMN IF NOT EXISTS "agentUsageReservationId" uuid;
ALTER TABLE public."AgentTask" ADD COLUMN IF NOT EXISTS "agentUsageReleaseRequested" boolean NOT NULL DEFAULT false;
ALTER TABLE public."AgentSchedule" ADD COLUMN IF NOT EXISTS "actorUserId" uuid;
ALTER TABLE public."WorkspaceSecret" ADD COLUMN IF NOT EXISTS "lastModifiedBy" uuid;
CREATE INDEX IF NOT EXISTS "AgentTask_agentUsageReservationId_idx"
  ON public."AgentTask" ("agentUsageReservationId")
  WHERE "agentUsageReservationId" IS NOT NULL;
