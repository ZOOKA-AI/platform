/**
 * Usage settlement also checks transferred Agent-task reservations (0083).
 * These focused ledger/provider fixtures never create a task, but must expose
 * the real columns consulted before a reservation may be returned.
 */
export const taskUsageFixtureSql = `
  CREATE TABLE "AgentTask" (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" varchar(64) NOT NULL,
    "actorUserId" uuid,
    status varchar(24) NOT NULL DEFAULT 'pending',
    "agentUsageReservationId" uuid,
    "agentUsageReleaseRequested" boolean NOT NULL DEFAULT false
  );
  CREATE TABLE "AgentExecution" (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" varchar(64) NOT NULL,
    "taskId" uuid NOT NULL REFERENCES "AgentTask"(id)
  );
`;
