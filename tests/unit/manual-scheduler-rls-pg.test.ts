import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, test, vi } from "vitest";
import {
  agentActorFixtureColumns,
  createFixtureDispatchUrl,
} from "./agent-actor-fixture";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

const session = vi.hoisted(() => ({ getWorkspaceContext: vi.fn() }));
vi.mock("@/lib/auth/workspace", () => session);

test("a manual run commits the owner's due task before scanning the queue", {
  skip: !inQueueGate,
}, async () => {
  const { adminUrl, runtimeUrl } = await createGateQueueDatabase(
    "zooka_manual_scheduler_test"
  );
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  const org = randomUUID(),
    user = randomUUID(),
    agent = randomUUID(),
    schedule = randomUUID();
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  vi.stubEnv("DATABASE_URL", adminUrl);
  vi.stubEnv("DATABASE_URL_PLATFORM", adminUrl);
  vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl);
  session.getWorkspaceContext.mockResolvedValue({
    role: "owner",
    organizationId: org,
    user: { id: user },
  });
  try {
    for (const file of [
      "0027_agent_command_center.sql",
      "pending/0028_agent_tenant_scope.sql",
      "pending/0030_agent_rls_policies.sql",
      "pending/0031_tenant_runtime_role.sql",
      "pending/0034_agent_execution.sql",
      "pending/0035_worker_lease_and_scheduler.sql",
      "pending/0038_schedule_and_agent_model.sql",
      "pending/0040_agent_tools_and_instructions.sql",
      "pending/0041_workspace_projects.sql",
      "pending/0070_agent_permissions.sql",
    ]) {
      await admin.unsafe(readFileSync(`lib/db/migrations/${file}`, "utf8"));
    }
    await admin.unsafe(agentActorFixtureColumns);
    vi.stubEnv(
      "DATABASE_URL_SERVICE",
      await createFixtureDispatchUrl(admin, adminUrl)
    );
    // Prove the independent transaction keeps the caller's subject as well as the workspace.
    await admin.unsafe(`ALTER TABLE "AgentSchedule" ENABLE ROW LEVEL SECURITY;
      GRANT SELECT, UPDATE ON "AgentSchedule" TO zooka_runtime;
      CREATE POLICY fixture_owner ON "AgentSchedule" TO zooka_runtime USING (
        "organizationId" = current_setting('app.organization_id', true)
        AND "createdBy" = current_setting('app.user_id', true)
      )`);
    await admin`INSERT INTO "AgentIdentity" (id,"organizationId",slug,"displayName",role,"keyHash","allowedTools",scopes)
       VALUES (${agent},${org},'manual','Manual','worker',${randomUUID()},'["workspace_readiness_inspect"]','["task:claim","task:report"]')`;
    await admin`INSERT INTO "AgentSchedule" (id,"organizationId","agentId",title,instruction,tool,"cronExpression","nextRunAt","createdBy","actorUserId")
       VALUES (${schedule},${org},${agent},'Workspace report','Read the fixture','workspace_readiness_inspect','0 2 * * *',now()-interval '1 minute',${user},${user})`;
    const { POST } = await import("@/app/api/agents/queue/run/route");
    for (const count of [1, 0]) {
      const response = await POST(
        new Request("http://localhost/api/agents/queue/run", {
          method: "POST",
          body: JSON.stringify({ limit: 1, displayedOrganizationId: org }),
        })
      );
      expect(response.status).toBe(200);
      const { result } = await response.json();
      expect(result).toMatchObject({
        ran: true,
        attempted: count,
        succeeded: count,
        failed: 0,
      });
      const [run] =
        await admin`SELECT detail FROM "SchedulerRun" WHERE id=${result.schedulerRunId}`;
      expect(run.detail.materialised.created).toBe(count);
      expect(JSON.stringify(run.detail)).not.toContain(user);
    }
    const attempts =
      await admin`SELECT e.status FROM "AgentExecution" e JOIN "AgentTask" t ON t.id=e."taskId" WHERE t."scheduleId"=${schedule}`;
    expect(attempts.map((row) => row.status)).toEqual(["succeeded"]);
  } finally {
    await admin.end({ timeout: 5 });
    vi.unstubAllEnvs();
  }
});
