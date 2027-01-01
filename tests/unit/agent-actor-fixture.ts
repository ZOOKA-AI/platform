import { randomUUID } from "node:crypto";
import type postgres from "postgres";

// Column subset from 0083 for these disposable fixtures. The actual release
// migration and its restrictive policies have separate acceptance coverage.
export const agentActorFixtureColumns = `
  ALTER TABLE "AgentTask" ADD COLUMN "actorUserId" uuid;
  ALTER TABLE "AgentTask" ADD COLUMN "agentUsageReservationId" uuid;
  ALTER TABLE "AgentTask" ADD COLUMN "agentUsageReleaseRequested" boolean NOT NULL DEFAULT false;
  ALTER TABLE "AgentSchedule" ADD COLUMN "actorUserId" uuid;
`;

// Both callers get the admin URL from createGateQueueDatabase, which only
// accepts fresh disposable databases on loopback.
export async function createFixtureDispatchUrl(
  db: ReturnType<typeof postgres>,
  adminUrl: string
) {
  const url = new URL(adminUrl);
  url.username = `zooka_fixture_dispatch_${randomUUID().replaceAll("-", "")}`;
  url.password = randomUUID();
  await db.unsafe(`
    CREATE ROLE ${url.username} LOGIN NOINHERIT NOSUPERUSER
      NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${url.password}';
    GRANT SELECT (id, "organizationId", "actorUserId", "ownerAgentId")
      ON "AgentTask" TO ${url.username};
    CREATE POLICY fixture_dispatch ON "AgentTask" FOR SELECT
      TO ${url.username} USING (true);
  `);
  return url.href;
}
