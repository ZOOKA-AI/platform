import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, test, vi } from "vitest";
import {
  agentActorFixtureColumns,
  createFixtureDispatchUrl,
} from "./agent-actor-fixture";
import {
  createGateQueueDatabase,
  focusedStudioTest,
  inQueueGate,
} from "./queue-disposable-pg";

const provider = vi.hoisted(() => ({
  id: "runcomfy-cloud",
  paid: true,
  submit: vi.fn(),
  status: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));
// Test-only operator authorization and a synthetic offer. Keep decideSpend,
// task approval, spend approval and the production transaction boundaries real.
vi.mock("@/lib/policy/owner-registry", () => ({
  paidGenerationDecision: () => "approved",
}));
vi.mock("@/lib/studio/gateway/router", () => ({
  routeGeneration: async () => ({
    chosen: {
      providerId: provider.id,
      modelId: "fixture",
      offer: { priceUsd: 0.1, priceUnit: "output" },
      cost: { usd: 0.1, note: "test quote" },
    },
  }),
}));
vi.mock("@/lib/studio/gateway/providers", () => ({
  providerById: () => provider,
}));
vi.mock("@/lib/studio/runcomfy", () => ({
  runcomfyToken: () => "fixture-only",
  getBalance: async () => ({ balanceMicrodollars: 1_000_000 }),
  RunComfyError: class RunComfyError extends Error {},
}));

async function prepare(db: ReturnType<typeof postgres>) {
  for (const migration of [
    "0027_agent_command_center.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0030_agent_rls_policies.sql",
    "pending/0034_agent_execution.sql",
    "pending/0035_worker_lease_and_scheduler.sql",
    "pending/0038_schedule_and_agent_model.sql",
    "pending/0040_agent_tools_and_instructions.sql",
    "pending/0041_workspace_projects.sql",
    "pending/0045_spend_approvals.sql",
    "pending/0070_agent_permissions.sql",
  ]) {
    await db.unsafe(readFileSync(`lib/db/migrations/${migration}`, "utf8"));
  }
  await db.unsafe(agentActorFixtureColumns);
  await db`GRANT SELECT ON "AgentDecision" TO zooka_runtime`;
  await db`GRANT SELECT, INSERT, UPDATE ON "AgentTask", "AgentApproval",
    "StudioSpendApproval" TO zooka_runtime`;
  await db`ALTER TABLE "StudioSpendApproval" ENABLE ROW LEVEL SECURITY`;
  await db`CREATE POLICY spend_scope ON "StudioSpendApproval"
    USING ("organizationId" = current_setting('app.organization_id', true))
    WITH CHECK ("organizationId" = current_setting('app.organization_id', true))`;
}

test("a studio approval commits before submission and survives a lost provider response", {
  skip: !(inQueueGate || focusedStudioTest),
  timeout: 60_000,
}, async () => {
  const { adminUrl, runtimeUrl } = await createGateQueueDatabase(
    "zooka_studio_approval_test"
  );
  // Independent of all pools opened by the application.
  const observer = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  const network = vi.fn().mockRejectedValue(new Error("unexpected request"));
  vi.stubGlobal("fetch", network);
  vi.stubEnv("DATABASE_URL", adminUrl);
  vi.stubEnv("POSTGRES_URL", adminUrl);
  vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl);
  vi.stubEnv("PAID_GENERATION_ENABLED", "true");
  vi.stubEnv("RUNCOMFY_MAX_SPEND_USD", "0.50");
  try {
    await prepare(observer);
    // Provision a fixture-only metadata channel, not the admin connection.
    vi.stubEnv(
      "DATABASE_URL_SERVICE",
      await createFixtureDispatchUrl(observer, adminUrl)
    );
    const { runTask, WORKER_TOOLS } = await import("@/lib/agents/worker");
    const { admittedStep, admitWorkspaceRun } = await import(
      "@/lib/agents/admission"
    );
    const { requestApproval, approveApproval } = await import(
      "@/lib/studio/spend-approvals"
    );
    const { commanderActiveDb } = await import("@/lib/db/tenant-context");
    const tool = "studio_ai_generate";
    const generation = vi.spyOn(WORKER_TOOLS[tool], "run");

    for (const mode of ["off", "on"]) {
      vi.stubEnv("TENANT_RLS_ENABLED", mode);
      const org = randomUUID();
      const step = admittedStep(org);
      const offer = {
        provider: provider.id,
        modelId: "fixture",
        capability: "image_generate",
      };
      const approve = async (target: typeof offer, quotedCostUsd: number) => {
        const { id } = await step(() =>
          requestApproval({
            organizationId: org,
            requestedBy: "fixture",
            ...target,
            operation: "generate",
            quotedCostUsd,
            idempotencyKey: randomUUID(),
          })
        );
        return step(() =>
          approveApproval({ organizationId: org, id, approvedBy: "owner" })
        );
      };
      const { id } = await approve(offer, 0.1);
      const observe = async (approvalId = id) => {
        const [row] = await observer`SELECT status, "consumedByJobId" AS job,
            "consumedAt" IS NOT NULL AS spent FROM "StudioSpendApproval"
            WHERE id=${approvalId} AND "organizationId"=${org}`;
        return row;
      };
      // Use fresh tasks and agents so neither retry limits nor process-local
      // deduplication can be mistaken for the durable spend gate.
      const attempt = async (organizationId: string, approvalId = id) => {
        const agent = randomUUID();
        const taskId = randomUUID();
        const payload = { tool, approvalId, prompt: taskId };
        await observer`INSERT INTO "AgentIdentity"
            (id,"organizationId",slug,"displayName",role,"keyHash","allowedTools")
            VALUES (${agent},${organizationId},${agent},'Fixture','worker',${randomUUID()},'["studio_ai_generate"]')`;
        await observer`INSERT INTO "AgentTask"
            (id,"organizationId","ownerAgentId",title,instruction,payload)
            VALUES (${taskId},${organizationId},${agent},'Fixture','Generate',${observer.json(payload)})`;
        const start = () =>
          runTask(
            { id: agent, organizationId, allowedTools: [tool] },
            {
              taskId,
              tool,
              step: admittedStep(organizationId),
              admission: () => admitWorkspaceRun(organizationId, 1),
            }
          );
        const pending = await start();
        expect({
          mode,
          status: pending.status,
          error: pending.error,
          execution: pending.executionId,
        }).toEqual({
          mode,
          status: "awaiting_approval",
          error: "approval_required",
          execution: null,
        });
        await observer`UPDATE "AgentApproval" SET status='approved',
            "decidedBy"='owner', "decidedAt"=now() WHERE "taskId"=${taskId}
            AND "organizationId"=${organizationId} AND status='pending'`;
        return start();
      };

      const jobId = randomUUID();
      const observations: unknown[] = [];
      provider.submit.mockReset().mockImplementation(async () => {
        observations.push([commanderActiveDb() === null, await observe()]);
        return { jobId };
      });
      provider.status.mockReset().mockImplementation(async () => {
        observations.push([commanderActiveDb() === null, await observe()]);
        throw new Error("lost response after acceptance");
      });
      // Each offer differs in just one field. The selected job costs less
      // than every approved ceiling, so price alone cannot reject it.
      for (const mismatch of [
        { provider: "other-provider" },
        { modelId: "other-model" },
        { capability: "video_generate" },
      ]) {
        const other = await approve({ ...offer, ...mismatch }, 0.2);
        generation.mockClear();
        expect((await attempt(org, other.id)).status).toBe("failed");
        expect(generation).toHaveBeenCalledTimes(1);
        await expect(generation.mock.results[0].value).resolves.toMatchObject({
          ok: false,
          error: "approval_generation_mismatch",
        });
        expect(provider.submit).not.toHaveBeenCalled();
        expect(provider.status).not.toHaveBeenCalled();
        expect(await observe(other.id)).toEqual({
          status: "approved",
          job: null,
          spent: false,
        });
      }

      generation.mockClear();
      expect((await attempt(randomUUID())).status).toBe("failed");
      await expect(generation.mock.results[0].value).resolves.toMatchObject({
        ok: false,
        error: expect.stringMatching(/^approval_(not_in_workspace|not_found)$/),
      });
      expect(provider.submit).not.toHaveBeenCalled();
      expect(await observe()).toEqual({
        status: "approved",
        job: null,
        spent: false,
      });

      expect((await attempt(org)).status).toBe("failed");
      expect(observations).toEqual([
        [
          true,
          {
            status: "consumed",
            job: expect.stringMatching(/^spend:/),
            spent: true,
          },
        ],
        [true, { status: "consumed", job: jobId, spent: true }],
      ]);
      const after = await observe();
      expect(after.job).toBe(jobId);
      expect(after.spent).toBe(true);
      expect(["consumed", "uncertain"]).toContain(after.status);
      expect((await attempt(org)).status).toBe("failed");
      expect(generation).toHaveBeenCalledTimes(3);
      await expect(generation.mock.results[2].value).resolves.toMatchObject({
        ok: false,
        error: expect.stringMatching(
          /^approval_(already_consumed|outcome_uncertain)$/
        ),
      });
      expect(provider.submit).toHaveBeenCalledTimes(1);
      expect(provider.status).toHaveBeenCalledTimes(1);
      expect(await observe()).toEqual(after);
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await observer.end({ timeout: 3 });
    const { closeTenantClient } = await import("@/lib/db/tenant-client");
    await closeTenantClient();
  }
});
