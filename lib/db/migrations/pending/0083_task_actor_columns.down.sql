-- Reverses 0083. Only safe while no deployed code reads or writes these columns.
DROP INDEX IF EXISTS public."AgentTask_agentUsageReservationId_idx";
ALTER TABLE public."AgentTask" DROP COLUMN IF EXISTS "actorUserId";
ALTER TABLE public."AgentTask" DROP COLUMN IF EXISTS "agentUsageReservationId";
ALTER TABLE public."AgentTask" DROP COLUMN IF EXISTS "agentUsageReleaseRequested";
ALTER TABLE public."AgentSchedule" DROP COLUMN IF EXISTS "actorUserId";
ALTER TABLE public."WorkspaceSecret" DROP COLUMN IF EXISTS "lastModifiedBy";
