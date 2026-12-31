import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, test, vi } from "vitest";
import {
  assertLiveFixtureTarget,
  requireLiveFixtureConfiguration,
} from "../helpers/live-fixture-target";
import { assertNativeFixtureIntegrity } from "../helpers/native-fixture-integrity";
import { requireTestMethod } from "./require-test-fixture";

/**
 * One real chain, end to end, against real services.
 *
 * Opt-in only (E2E_LIVE=1) because it reads a real repository and a real Vercel
 * account. Read-only throughout: nothing is created, deployed or changed outside
 * this development database.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    throw new Error(
      "shared connection used: the request escaped its tenant scope"
    );
  },
}));

import { createTask, getTask, listTasks } from "@/lib/agents/command-center";
import { withCommanderScope as realCommanderScope } from "@/lib/agents/commander-scope";
import { runScheduler } from "@/lib/agents/scheduler";
import { executionReport } from "@/lib/agents/worker";
import { createCommanderTools } from "@/lib/ai/tools/commander";
import { encryptTokens } from "@/lib/integrations/catalog";
import {
  nativeTaskUser,
  seedNativePersonalToken,
  seedNativeTaskActors,
} from "../helpers/native-task-actors";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = process.env.E2E_LIVE === "1";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const AGENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_A = nativeTaskUser(ORG_A);
function withCommanderScope<T>(organizationId: string, work: () => Promise<T>) {
  return realCommanderScope(organizationId, work, USER_A);
}

let admin: ReturnType<typeof postgres>;
let liveRepo: string;

describe.skipIf(!ready)("real end-to-end chain", () => {
  beforeAll(async () => {
    // All credentials and local disposable binding must pass before any write.
    const fixture = requireLiveFixtureConfiguration(process.env, "e2e");
    liveRepo = fixture.repo;
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    process.env.DATABASE_URL_SERVICE = ADMIN as string;
    process.env.DATABASE_URL_PLATFORM = ADMIN as string;
    process.env.WORKER_GITHUB_ALLOWED_REPOS = liveRepo;
    delete process.env.WORKER_ALLOW_SHARED_CREDENTIAL;
    process.env.SCHEDULER_TOOL = "github_repo_inspect";
    // Ephemeral key for real test credentials; never inherit a production key.
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");

    admin = postgres(ADMIN as string, { max: 1 });
    await assertLiveFixtureTarget(admin, fixture.name);
    const runtime = postgres(RUNTIME as string, { max: 1 });
    try {
      await assertLiveFixtureTarget(runtime, fixture.name);
    } finally {
      await runtime.end({ timeout: 5 });
    }
    await admin.unsafe("select pg_advisory_lock(727272)");
    await assertNativeFixtureIntegrity(admin);
    await admin`delete from "SchedulerRun"`;
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    await admin`delete from "AgentIdentity"`;
    await seedNativeTaskActors(admin, [ORG_A]);
    await admin`delete from personal_integration_connection
      where organization_id = ${ORG_A} and user_id = ${USER_A}`;
    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId")
                values (${AGENT_A},'a-agent','A','worker','ha',${ORG_A})`;
    // Only explicitly supplied credentials for this isolated actor are used.
    const github = process.env.LIVE_GITHUB_TOKEN;
    const vercel = process.env.LIVE_VERCEL_TOKEN;
    if (!github || !vercel || !process.env.LIVE_VERCEL_PROJECT_ID) {
      throw new Error(
        "E2E_LIVE requires both personal test credentials and an explicit Vercel project ID"
      );
    }
    await seedNativePersonalToken(admin, ORG_A, github);
    await admin`insert into personal_integration_connection
      (organization_id, user_id, provider_id, source, encrypted_tokens, status)
      values (${ORG_A}, ${USER_A}, 'vercel', 'token',
        ${encryptTokens({ accessToken: vercel })}, 'connected')`;
  }, 120_000);

  afterAll(async () => {
    await admin
      ?.unsafe("select pg_advisory_unlock(727272)")
      .catch(() => undefined);
    await admin?.end({ timeout: 5 });
  }, 30_000);

  test("task -> scheduler -> worker -> live GitHub -> evidence -> history", async () => {
    const task = await withCommanderScope(ORG_A, () =>
      createTask({
        organizationId: ORG_A,
        title: "Inspect the authorised repository",
        instruction: `Read ${liveRepo} metadata and package.json`,
        createdBy: "owner",
        actorUserId: USER_A,
        payload: {
          tool: "github_repo_inspect",
          repo: liveRepo,
          paths: ["package.json"],
        },
      })
    );
    console.log("E2E_TASK", task.id, task.status);

    const result = await runScheduler({
      batchSize: 1,
      globalLimit: 2,
      perOrganizationLimit: 1,
      tool: "github_repo_inspect",
    });
    console.log("E2E_SCHEDULER", JSON.stringify(result));

    assert.equal(result.attempted, 1);
    assert.equal(
      result.outcomes[0].status,
      "completed",
      `worker said: ${result.outcomes[0].error}`
    );

    const stored = await withCommanderScope(ORG_A, () =>
      getTask({ organizationId: ORG_A, taskId: task.id })
    );
    const report = await withCommanderScope(ORG_A, () =>
      executionReport(ORG_A, task.id)
    );
    console.log(
      "E2E_EVIDENCE",
      JSON.stringify({
        status: stored?.status,
        report,
        evidence: stored?.evidence?.slice(0, 300),
      })
    );

    assert.equal(stored?.status, "completed");
    assert.equal(report?.status, "succeeded");
    assert.ok(report?.evidenceRef?.startsWith("execution:"));
    assert.match(report?.resultSummary ?? "", /branch main/);

    const [run] =
      await admin`select status, "claimedCount", "succeededCount" from "SchedulerRun" where id = ${String(result.schedulerRunId)}`;
    assert.equal(run.succeededCount, 1);
  }, 90_000);

  test("an Agent-mode chat command becomes real work and a verified result", async () => {
    // A live fixture heartbeat makes this a deterministic queue/scheduler path.
    // It prevents the in-process background worker from racing this explicit pass.
    await admin`update "AgentIdentity" set "lastSeenAt" = now() where id = ${AGENT_A}`;
    // What the model can actually call in a conversation: create, then read.
    const tools = createCommanderTools({
      organizationId: ORG_A,
      userId: USER_A,
      canManage: true,
      agentAccessAuthorized: true,
    });
    const queued = (await requireTestMethod(
      tools.createExecutionTask,
      "execute"
    )(
      {
        title: "Report the authorised repository state",
        instruction: `Read ${liveRepo} metadata and report branch, size and last push`,
        payload: { tool: "github_repo_inspect", repo: liveRepo },
      },
      { toolCallId: "chat-1", messages: [] } as never
    )) as { ok: boolean; taskId: string; status: string };
    console.log("CHAT_QUEUED", JSON.stringify(queued));
    assert.equal(queued.ok, true);
    assert.equal(
      queued.status,
      "pending",
      "the chat tool may not report work as done"
    );

    // Scheduler claims it, in a bounded pass.
    const pass = await runScheduler({
      batchSize: 1,
      globalLimit: 2,
      perOrganizationLimit: 1,
      tool: "github_repo_inspect",
    });
    console.log(
      "CHAT_SCHEDULER",
      JSON.stringify({ run: pass.schedulerRunId, outcome: pass.outcomes[0] })
    );
    assert.equal(
      pass.outcomes[0]?.status,
      "completed",
      `worker said ${pass.outcomes[0]?.error}`
    );

    // The same tool the model uses to tell the user what happened.
    const status = (await requireTestMethod(
      tools.getExecutionStatus,
      "execute"
    )({ taskId: queued.taskId }, {
      toolCallId: "chat-2",
      messages: [],
    } as never)) as Record<string, unknown>;
    console.log("CHAT_STATUS", JSON.stringify(status));

    const history = await withCommanderScope(ORG_A, () =>
      listTasks({ organizationId: ORG_A, limit: 20 })
    );
    const row = history.find((task) => task.id === queued.taskId);
    console.log(
      "CHAT_HISTORY",
      JSON.stringify({
        taskId: row?.id,
        status: row?.status,
        evidence: String(row?.evidence).slice(0, 160),
      })
    );
    assert.equal(row?.status, "completed");
    assert.match(String(row?.evidence), /branch main/);
  }, 90_000);

  test("the same chain reads the actor's Vercel deployments", async () => {
    const task = await withCommanderScope(ORG_A, () =>
      createTask({
        organizationId: ORG_A,
        title: "Inspect deployments",
        instruction:
          "List recent deployments for the explicit QA-authorized project",
        createdBy: "owner",
        actorUserId: USER_A,
        payload: { projectId: process.env.LIVE_VERCEL_PROJECT_ID },
      })
    );
    const result = await runScheduler({
      batchSize: 1,
      globalLimit: 2,
      perOrganizationLimit: 1,
      tool: "vercel_deployment_inspect",
    });
    const stored = await withCommanderScope(ORG_A, () =>
      getTask({ organizationId: ORG_A, taskId: task.id })
    );
    const report = await withCommanderScope(ORG_A, () =>
      executionReport(ORG_A, task.id)
    );
    console.log(
      "E2E_VERCEL",
      JSON.stringify({
        outcome: result.outcomes[0],
        status: stored?.status,
        summary: report?.resultSummary,
      })
    );
    assert.equal(
      stored?.status,
      "completed",
      `vercel tool failed: ${result.outcomes[0]?.error}`
    );
    assert.equal(report?.status, "succeeded");
    assert.ok(report?.evidenceRef?.startsWith("execution:"));
    const evidence = JSON.parse(stored?.evidence ?? "null");
    assert.equal(evidence?.tool, "vercel_deployment_inspect");
    assert.equal(
      evidence?.result?.project?.id,
      process.env.LIVE_VERCEL_PROJECT_ID
    );
    assert.ok(Array.isArray(evidence?.result?.deployments));
  }, 90_000);
});
