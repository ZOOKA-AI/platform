/**
 * The provider fixtures do not enqueue tasks. Settlement still checks for a
 * transfer to a persisted task before deleting a reservation.
 */
export function taskUsageFixture(role: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(role)) {
    throw new Error("Invalid fixture runtime role");
  }
  return `
    CREATE TABLE "AgentTask" (
      id uuid PRIMARY KEY,
      "organizationId" uuid NOT NULL REFERENCES "Organization",
      status text NOT NULL,
      "agentUsageReservationId" uuid,
      "agentUsageReleaseRequested" boolean NOT NULL DEFAULT false
    );
    CREATE TABLE "AgentExecution" (
      id uuid PRIMARY KEY,
      "taskId" uuid NOT NULL REFERENCES "AgentTask",
      "organizationId" uuid NOT NULL REFERENCES "Organization"
    );
    ALTER TABLE "AgentTask" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "AgentTask" FORCE ROW LEVEL SECURITY;
    ALTER TABLE "AgentExecution" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "AgentExecution" FORCE ROW LEVEL SECURITY;
    CREATE POLICY fixture_task ON "AgentTask" TO "${role}"
      USING ("organizationId" = fixture_authorized_org())
      WITH CHECK ("organizationId" = fixture_authorized_org());
    CREATE POLICY fixture_execution ON "AgentExecution" FOR SELECT TO "${role}"
      USING ("organizationId" = fixture_authorized_org());
    GRANT SELECT ON "AgentTask", "AgentExecution" TO "${role}";
    GRANT UPDATE ("agentUsageReservationId", "agentUsageReleaseRequested")
      ON "AgentTask" TO "${role}";
  `;
}
