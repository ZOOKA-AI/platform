import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, test, vi } from "vitest";
import { assertNativeFixtureIntegrity } from "../helpers/native-fixture-integrity";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

/**
 * The scheduler on a real PostgreSQL server.
 *
 * Three properties matter more than any other: it cannot run twice at once, it
 * cannot let one workspace monopolise the queue, and it cannot leave a task
 * looking busy for ever after a worker disappears.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/evolution/daily-trigger", () => ({
  evolutionWorkspaces: () => [],
  enqueueDailyEvolution: async () => [],
  findPreviousPendingEvolution: async () => [],
}));
vi.mock("@/lib/ops/owner-alerts", () => ({
  checkStaleApprovals: async () => ({ status: "ok", count: 0 }),
  checkStuckTasks: async () => null,
}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));
vi.mock("@/lib/db/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/queries")>();
  const { commanderActiveDb } = await import("@/lib/db/tenant-context");
  return {
    getWorkspaceBilling: async () => nativeTaskBilling(),
    reserveWorkspaceUsage: actual.reserveWorkspaceUsage,
    settleWorkspaceUsageReservation: actual.settleWorkspaceUsageReservation,
    get db() {
      const scoped = commanderActiveDb();
      if (scoped) {
        return scoped;
      }
      throw new Error(
        "shared connection used: the request escaped its tenant scope"
      );
    },
  };
});

import { createTask } from "@/lib/agents/command-center";
import { withCommanderScope as realCommanderScope } from "@/lib/agents/commander-scope";
import { argumentsFromText, runScheduler } from "@/lib/agents/scheduler";
import { declaredTaskPayload, toolPayloadFor } from "@/lib/agents/tool-payload";
import { WORKER_TOOLS } from "@/lib/agents/worker";
import {
  nativeTaskBilling,
  nativeTaskUser,
  seedNativePersonalToken,
  seedNativeTaskActors,
} from "../helpers/native-task-actors";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
function withCommanderScope<T>(organizationId: string, work: () => Promise<T>) {
  return realCommanderScope(
    organizationId,
    work,
    nativeTaskUser(organizationId)
  );
}

const AGENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LOCK_KEY = 8_135_713;

describe("skill arguments in task text", () => {
  const task = {
    id: "task",
    organizationId: "org",
    createdAt: new Date(),
    payload: null,
  };
  test("accepts one explicit command and lets payload override it", () => {
    const args = argumentsFromText("load_skill", {
      ...task,
      title: "load_skill brand-writing",
    });
    assert.deepEqual(args, { name: "brand-writing" });
    assert.deepEqual(toolPayloadFor("load_skill", { ...args, name: "other" }), {
      name: "other",
    });
  });
  test("does not guess names or choose between ambiguous commands", () => {
    for (const instruction of [
      "load_skill",
      "load_skill foo--bar",
      "load_skill foo load_skill bar",
      "load_skill foo,foo",
      "load_skill foo,",
    ]) {
      assert.deepEqual(
        argumentsFromText("load_skill", { ...task, instruction }),
        {}
      );
    }
  });
  test("passes one explicit ordered bundle to the worker", () => {
    const args = argumentsFromText("load_skill", {
      ...task,
      instruction: "Use load_skill design,writing.",
    });
    assert.deepEqual(
      toolPayloadFor("load_skill", { ...args, organizationId: "ignored" }),
      {
        names: ["design", "writing"],
      }
    );
  });
  test("accepts only bounded skill bundles in declared task payloads", () => {
    const bundle = { tool: "load_skill", names: ["design", "writing"] };
    assert.deepEqual(declaredTaskPayload.parse(bundle), bundle);
    assert.equal(
      declaredTaskPayload.safeParse({ ...bundle, organizationId: "other" })
        .success,
      false
    );
    assert.equal(
      declaredTaskPayload.safeParse({ ...bundle, names: ["design", "design"] })
        .success,
      false
    );
  });
});

let admin: ReturnType<typeof postgres>;
let fixtureReady = false;

const okFetch = (async (url: string) => {
  if (
    String(url).includes("/user/repos") ||
    String(url).includes("/installation/repositories")
  ) {
    return new Response(
      JSON.stringify({ repositories: [{ full_name: "zooka-ai/chatbot" }] }),
      { status: 200 }
    );
  }
  if (String(url).includes("/repos/zooka-ai/chatbot")) {
    return new Response(
      JSON.stringify({
        full_name: "zooka-ai/chatbot",
        private: false,
        default_branch: "main",
        size: 10,
      }),
      { status: 200 }
    );
  }
  return new Response("{}", { status: 404 });
}) as unknown as typeof fetch;

async function queue(
  organizationId: string,
  count: number,
  payload: Record<string, unknown> = {
    tool: "github_repo_inspect",
    repo: "zooka-ai/chatbot",
  }
) {
  const ids: string[] = [];
  await seedNativeTaskActors(admin, [organizationId]);
  await seedNativePersonalToken(admin, organizationId);
  for (let i = 0; i < count; i += 1) {
    const task = await withCommanderScope(organizationId, () =>
      createTask({
        organizationId,
        title: `t${i}`,
        instruction: "inspect",
        createdBy: "owner",
        actorUserId: nativeTaskUser(organizationId),
        payload,
      })
    );
    ids.push(task.id);
  }
  return ids;
}

describe.skipIf(!ready)("scheduler", () => {
  beforeAll(async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    process.env.DATABASE_URL_SERVICE = ADMIN as string;
    // Local development server only; the guard in platform-client refuses
    // production hosts outright.
    process.env.DATABASE_URL_PLATFORM = ADMIN as string;
    process.env.WORKER_ALLOW_SHARED_CREDENTIAL = "1";
    process.env.GITHUB_ACCESS_TOKEN = `ghp_${"a".repeat(36)}`;
    process.env.WORKER_GITHUB_ALLOWED_REPOS = "zooka-ai/chatbot";
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

    admin = postgres(ADMIN as string, { max: 1 });
    await admin.unsafe("select pg_advisory_lock(727272)");

    await assertNativeFixtureIntegrity(admin);
    fixtureReady = true;
    await admin`delete from "SchedulerRun"`;
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentDecision"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    await admin`delete from "AgentIdentity"`;
    await seedNativeTaskActors(admin, [ORG_A, ORG_B]);
    await admin`delete from personal_integration_connection where organization_id in (${ORG_A}, ${ORG_B})`;
    await seedNativePersonalToken(admin, ORG_A);
    await seedNativePersonalToken(admin, ORG_B);

    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId")
                values (${AGENT_A},'a-agent','A','worker','ha',${ORG_A}),
                       (${AGENT_B},'b-agent','B','worker','hb',${ORG_B})`;
  }, 120_000);

  afterAll(async () => {
    if (!admin) {
      return;
    }
    try {
      if (fixtureReady) {
        // The self-host worker scans every workspace on this server.
        await admin`delete from "AgentExecution" where "organizationId" in (${ORG_A}, ${ORG_B})`;
        await admin`delete from "AgentApproval" where "organizationId" in (${ORG_A}, ${ORG_B})`;
        await admin`delete from "AgentTask" where "organizationId" in (${ORG_A}, ${ORG_B})`;
      }
    } finally {
      await admin.unsafe("select pg_advisory_unlock(727272)");
      await admin.end({ timeout: 5 });
    }
  }, 30_000);

  test("a second scheduler cannot run while the first holds the lock", async () => {
    await queue(ORG_A, 1);
    const holder = postgres(ADMIN as string, { max: 1 });
    try {
      await holder`select pg_advisory_lock(${LOCK_KEY})`;
      const result = await runScheduler({
        batchSize: 5,
        globalLimit: 5,
        perOrganizationLimit: 5,
        fetchImpl: okFetch,
      });
      assert.equal(result.ran, false);
      assert.equal(result.reason, "overlapping_run");
      const [row] =
        await admin`select count(*)::int as n from "AgentTask" where status <> 'pending'`;
      assert.equal(row.n, 0, "nothing was claimed by the locked-out run");
    } finally {
      await holder`select pg_advisory_unlock(${LOCK_KEY})`.catch(
        () => undefined
      );
      await holder.end({ timeout: 5 });
    }
  });

  test("one workspace cannot exceed its own concurrency limit", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 3);
    const result = await runScheduler({
      batchSize: 5,
      globalLimit: 5,
      perOrganizationLimit: 1,
      fetchImpl: okFetch,
    });
    assert.equal(result.ran, true);
    assert.equal(
      result.attempted,
      1,
      "only one task from the workspace was taken"
    );
  });

  test("two workspaces share the batch instead of one taking all of it", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 3);
    await queue(ORG_B, 1);
    const result = await runScheduler({
      batchSize: 2,
      globalLimit: 5,
      perOrganizationLimit: 1,
      fetchImpl: okFetch,
    });
    const orgs = new Set(result.outcomes.map((o) => o.organizationId));
    assert.equal(result.attempted, 2);
    assert.equal(
      orgs.size,
      2,
      "the busier workspace did not starve the quieter one"
    );
  });

  test("a task waiting for approval does not hold up the work queued behind it", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const [held, next] = await queue(ORG_A, 2);
    const [other] = await queue(ORG_B, 1);
    await admin`update "AgentTask" set "createdAt" = now() - interval '6 days' where id = ${held}`;
    await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status)
                values (${held}, ${ORG_A}, 'owner sign-off', 'pending')`;

    for (let pass = 0; pass < 2; pass += 1) {
      const result = await runScheduler({
        batchSize: 4,
        globalLimit: 4,
        perOrganizationLimit: 1,
        fetchImpl: okFetch,
      });
      if (pass === 0) {
        const picked = result.outcomes.map((o) => o.taskId).sort();
        assert.deepEqual(
          picked,
          [next, other].sort(),
          "the held task was passed over, not retried"
        );
        const [row] =
          await admin`select detail from "SchedulerRun" where id = ${String(result.schedulerRunId)}`;
        assert.equal(
          (row.detail as { queue: { waitingApproval: number } }).queue
            .waitingApproval,
          1
        );
      } else {
        assert.equal(
          result.outcomes.some((o) => o.taskId === held),
          false,
          "still waiting, never dispatched"
        );
      }
    }
    const [task] =
      await admin`select status from "AgentTask" where id = ${held}`;
    assert.equal(
      task.status,
      "pending",
      "waiting for the owner is not a failure"
    );
  });

  test("a manual gate without a request cannot starve a single-slot queue", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const [held, ready] = await queue(ORG_A, 2);
    await admin`update "AgentTask" set "approvalRequired"=true, "createdAt"=now()-interval '1 day' where id=${held}`;
    await admin`update "AgentTask" set payload='{"tool":"github_repo_inspect","repo":"zooka-ai/chatbot"}'
      where "organizationId"=${ORG_A} and id in (${held},${ready})`;
    const run = () =>
      runScheduler({
        organizationId: ORG_A,
        batchSize: 1,
        globalLimit: 2,
        perOrganizationLimit: 1,
        fetchImpl: okFetch,
      });
    const first = await run();
    assert.equal(first.outcomes[0]?.error, "approval_required");
    const second = await run();
    assert.deepEqual(
      second.outcomes.map((o) => o.taskId),
      [ready]
    );
    assert.equal(second.succeeded, 1, JSON.stringify(second.outcomes));
    assert.equal((await run()).attempted, 0);
    const requests =
      await admin`select status from "AgentApproval" where "taskId"=${held} and "organizationId"=${ORG_A}`;
    assert.deepEqual(
      requests.map((row) => row.status),
      ["pending"]
    );
    const heldRuns =
      await admin`select id from "AgentExecution" where "taskId"=${held}`;
    assert.equal(heldRuns.length, 0);
  });

  test("a decided approval releases the task to the queue exactly once", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const [held] = await queue(ORG_A, 1);
    await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status)
                values (${held}, ${ORG_A}, 'owner sign-off', 'pending')`;
    const before = await runScheduler({
      batchSize: 2,
      globalLimit: 2,
      perOrganizationLimit: 2,
      fetchImpl: okFetch,
    });
    assert.equal(before.attempted, 0);

    await admin`update "AgentApproval" set status = 'rejected', "decidedBy" = 'owner', "decidedAt" = now() where "taskId" = ${held}`;
    const after = await runScheduler({
      batchSize: 2,
      globalLimit: 2,
      perOrganizationLimit: 2,
      fetchImpl: okFetch,
    });
    assert.deepEqual(
      after.outcomes.map((o) => o.taskId),
      [held]
    );
    const [task] =
      await admin`select status from "AgentTask" where id = ${held}`;
    assert.equal(
      task.status,
      "failed",
      "a refused approval closes the task instead of looping"
    );
    const again = await runScheduler({
      batchSize: 2,
      globalLimit: 2,
      perOrganizationLimit: 2,
      fetchImpl: okFetch,
    });
    assert.equal(again.attempted, 0, "nothing is dispatched twice");
  });

  test("held workspaces cannot hide a runnable one beyond the scan bound: the next pass resumes", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const [held] = await queue(ORG_A, 1);
    await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status)
                values (${held}, ${ORG_A}, 'owner sign-off', 'pending')`;
    const [ready] = await queue(ORG_B, 1);
    // One workspace per pass: the oldest is held, so the first pass finds nothing to run but
    // records where it stopped; the second starts after it and reaches the runnable workspace.
    const first = await runScheduler({
      batchSize: 1,
      globalLimit: 1,
      perOrganizationLimit: 1,
      maxWorkspaceScan: 1,
      fetchImpl: okFetch,
    });
    assert.equal(first.attempted, 0);
    const [firstRow] =
      await admin`select detail from "SchedulerRun" where id = ${String(first.schedulerRunId)}`;
    assert.equal(
      (
        firstRow.detail as {
          queue: { resumeAfter: { organizationId: string } };
        }
      ).queue.resumeAfter.organizationId,
      ORG_A
    );
    // An owner checking the held workspace cannot reset the shared cron cursor.
    const manual = await runScheduler({
      organizationId: ORG_A,
      fetchImpl: okFetch,
    });
    assert.equal(manual.attempted, 0);
    const second = await runScheduler({
      batchSize: 1,
      globalLimit: 1,
      perOrganizationLimit: 1,
      maxWorkspaceScan: 1,
      fetchImpl: okFetch,
    });
    assert.deepEqual(
      second.outcomes.map((o) => o.taskId),
      [ready]
    );
    const [secondRow] =
      await admin`select detail from "SchedulerRun" where id = ${String(second.schedulerRunId)}`;
    assert.equal(
      (secondRow.detail as { queue: { resumeAfter: unknown } }).queue
        .resumeAfter,
      null
    );
  });

  for (const maxWorkspaceScan of [1, 100]) {
    test(`a full pass rotates past a workspace pinned by a held task (scan ${maxWorkspaceScan})`, async () => {
      await admin`delete from "SchedulerRun"`;
      await admin`delete from "AgentExecution"`;
      await admin`delete from "AgentApproval"`;
      await admin`delete from "AgentTask"`;
      const [held] = await queue(ORG_A, 1);
      await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status)
                values (${held}, ${ORG_A}, 'owner sign-off', 'pending')`;
      const [ready] = await queue(ORG_B, 1);
      await queue(ORG_A, 2);
      await admin`update "AgentTask" set payload='{"tool":"github_repo_inspect","repo":"zooka-ai/chatbot"}'
        where "organizationId" in (${ORG_A},${ORG_B}) and id <> ${held}`;
      const config = {
        batchSize: 1,
        globalLimit: 1,
        perOrganizationLimit: 1,
        maxWorkspaceScan,
        fetchImpl: okFetch,
      };
      const first = await runScheduler(config);
      assert.equal(first.succeeded, 1);
      assert.equal(first.failed, 0);
      assert.deepEqual(
        first.outcomes.map((o) => o.organizationId),
        [ORG_A]
      );
      const second = await runScheduler(config);
      assert.equal(second.succeeded, 1);
      assert.equal(second.failed, 0);
      assert.deepEqual(
        second.outcomes.map((o) => o.taskId),
        [ready]
      );
      const [task] =
        await admin`select status from "AgentTask" where id = ${held}`;
      assert.equal(task.status, "pending");
    });
  }

  test("a growing backlog cannot extend a rotation past the last waiting workspace", async () => {
    await admin`delete from "SchedulerRun"`;
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const third = randomUUID();
    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId")
              values (${randomUUID()},'c-agent','C','worker','hc',${third})`;
    try {
      const [held] = await queue(ORG_A, 1);
      await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status)
                values (${held}, ${ORG_A}, 'owner sign-off', 'pending')`;
      await queue(ORG_A, 2);
      for (const org of [ORG_B, third, ORG_B, third]) {
        await queue(org, 1);
      }
      await admin`update "AgentTask" set payload='{"tool":"github_repo_inspect","repo":"zooka-ai/chatbot"}'
        where "organizationId" in (${ORG_A},${ORG_B},${third}) and id <> ${held}`;
      for (const expected of [ORG_A, ORG_B, third, ORG_A]) {
        const result = await runScheduler({
          batchSize: 1,
          globalLimit: 1,
          perOrganizationLimit: 1,
          fetchImpl: okFetch,
        });
        assert.equal(result.succeeded, 1);
        assert.deepEqual(
          result.outcomes.map((o) => o.organizationId),
          [expected]
        );
      }
    } finally {
      await admin`delete from "AgentExecution" where "organizationId"=${third}`;
      await admin`delete from "AgentTask" where "organizationId"=${third}`;
      await admin`delete from "AgentIdentity" where "organizationId"=${third}`;
    }
  });

  for (const pinned of [true, false]) {
    test(`a two-slot pass fills across rounds without repeat visits (held: ${pinned})`, async () => {
      await admin`delete from "SchedulerRun"`;
      await admin`delete from "AgentExecution"`;
      await admin`delete from "AgentApproval"`;
      await admin`delete from "AgentTask"`;
      const third = randomUUID();
      const spaces = [ORG_A, ORG_B, third];
      await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId")
              values (${randomUUID()},'c-agent','C','worker','hc',${third})`;
      try {
        if (pinned) {
          for (const org of spaces) {
            const [held] = await queue(org, 1);
            await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status)
                values (${held}, ${org}, 'owner sign-off', 'pending')`;
          }
        }
        for (const org of [...spaces, ...spaces]) {
          const [ready] = await queue(org, 1);
          await admin`update "AgentTask" set payload='{"tool":"github_repo_inspect","repo":"zooka-ai/chatbot"}' where id=${ready}`;
        }
        for (const expected of [
          [ORG_A, ORG_B],
          [third, ORG_A],
          [ORG_B, third],
        ]) {
          const result = await runScheduler({
            batchSize: 2,
            globalLimit: 2,
            perOrganizationLimit: 1,
            fetchImpl: okFetch,
          });
          assert.equal(result.succeeded, 2);
          assert.deepEqual(
            result.outcomes.map((o) => o.organizationId),
            expected
          );
        }
      } finally {
        await admin`delete from "AgentExecution" where "organizationId"=${third}`;
        await admin`delete from "AgentApproval" where "organizationId"=${third}`;
        await admin`delete from "AgentTask" where "organizationId"=${third}`;
        await admin`delete from "AgentIdentity" where "organizationId"=${third}`;
      }
    });
  }

  test("an old pending approval does not hide a newer decision", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const [held] = await queue(ORG_A, 1);
    await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status,"createdAt")
                values (${held}, ${ORG_A}, 'first request', 'pending', now() - interval '1 hour')`;
    await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status,"decidedBy","decidedAt")
                values (${held}, ${ORG_A}, 'second request', 'rejected', 'owner', now())`;
    const result = await runScheduler({
      batchSize: 2,
      globalLimit: 2,
      perOrganizationLimit: 2,
      fetchImpl: okFetch,
    });
    assert.deepEqual(
      result.outcomes.map((o) => o.taskId),
      [held],
      "the newest decision releases it"
    );
  });

  test("a workspace may run two tasks in one pass, and they run side by side", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 3);
    const result = await runScheduler({
      batchSize: 5,
      globalLimit: 5,
      perOrganizationLimit: 2,
      fetchImpl: okFetch,
    });
    assert.equal(result.attempted, 2);
    assert.equal(
      new Set(result.outcomes.map((o) => o.taskId)).size,
      2,
      "two different tasks, no duplicate"
    );
  });

  test("an emergency-stopped workspace is left alone while others keep running", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 2);
    const [other] = await queue(ORG_B, 1);
    await admin`insert into "AgentDecision" (title, body, state, "organizationId")
                values ('Emergency stop', 'test', 'EMERGENCY_STOP', ${ORG_A})`;
    try {
      const result = await runScheduler({
        batchSize: 4,
        globalLimit: 4,
        perOrganizationLimit: 2,
        fetchImpl: okFetch,
      });
      assert.deepEqual(
        result.outcomes.map((o) => o.taskId),
        [other]
      );
      const [row] =
        await admin`select detail from "SchedulerRun" where id = ${String(result.schedulerRunId)}`;
      assert.equal(
        (row.detail as { queue: { stopped: number } }).queue.stopped,
        1
      );
    } finally {
      await admin`delete from "AgentDecision" where "organizationId" = ${ORG_A}`;
    }
  });

  test("the global limit caps the whole batch", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 2);
    await queue(ORG_B, 2);
    const result = await runScheduler({
      batchSize: 5,
      globalLimit: 1,
      perOrganizationLimit: 5,
      fetchImpl: okFetch,
    });
    assert.equal(result.attempted, 1);
  });

  test("a task whose worker vanished is repaired and requeued (read-only tool), never completed by recovery", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    const [taskId] = await queue(ORG_A, 1);
    await admin`insert into "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt","startedAt")
                values (${taskId}, ${ORG_A}, ${AGENT_A}, 'github_repo_inspect', 1, 'running', now() - interval '5 minutes', now() - interval '6 minutes')`;
    await admin`update "AgentTask" set status='in_progress', "ownerAgentId"=${AGENT_A} where id=${taskId}`;

    const result = await runScheduler({
      batchSize: 0,
      globalLimit: 5,
      perOrganizationLimit: 5,
      fetchImpl: okFetch,
    });
    assert.equal(result.reclaimed, 1, "the abandoned attempt was reclaimed");

    const [execution] =
      await admin`select status, error from "AgentExecution" where "taskId"=${taskId}`;
    assert.equal(execution.status, "timed_out");
    assert.equal(execution.error, "lease_expired");

    // github_repo_inspect is read-only, so the task goes back to the queue rather than ending
    // failed for good (the scheduler only dispatches pending tasks). Recovery never marks it done.
    const [task] =
      await admin`select status, evidence, "ownerAgentId" from "AgentTask" where id=${taskId}`;
    assert.equal(task.status, "pending");
    assert.equal(task.ownerAgentId, null);
    assert.match(task.evidence, /Lease expired.*Requeued/);
  });

  test("a task whose worker vanished mid-write is closed failed, not repeated", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    const [taskId] = await queue(ORG_A, 1);
    await admin`insert into "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt","startedAt")
                values (${taskId}, ${ORG_A}, ${AGENT_A}, 'project_document_create', 1, 'running', now() - interval '5 minutes', now() - interval '6 minutes')`;
    await admin`update "AgentTask" set status='in_progress', "ownerAgentId"=${AGENT_A} where id=${taskId}`;

    const result = await runScheduler({
      batchSize: 0,
      globalLimit: 5,
      perOrganizationLimit: 5,
      fetchImpl: okFetch,
    });
    assert.equal(result.reclaimed, 1);
    const [task] =
      await admin`select status, evidence from "AgentTask" where id=${taskId}`;
    assert.equal(task.status, "failed");
    assert.match(task.evidence, /Lease expired.*Closed by recovery/);
  });

  test("an expired paid-media attempt is closed once and never dispatched on either pass", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    const [taskId] = await queue(ORG_A, 1);
    await admin`update "AgentTask"
      set status='in_progress', "ownerAgentId"=${AGENT_A}, payload='{"tool":"studio_ai_generate"}'
      where id=${taskId}`;
    const [original] = await admin`insert into "AgentExecution"
      ("taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt","startedAt")
      values (${taskId}, ${ORG_A}, ${AGENT_A}, 'studio_ai_generate', 1, 'running',
              now() - interval '5 minutes', now() - interval '6 minutes') returning id`;

    const { GET } = await import("@/app/api/agents/scheduler/route");
    const token = randomUUID();
    vi.stubEnv("CRON_SECRET", token);
    const endpoint = "http://localhost/api/agents/scheduler";
    // Keep the registry's real retry policy. A regression must never reach generation or network I/O.
    const generate = vi
      .spyOn(WORKER_TOOLS.studio_ai_generate, "run")
      .mockRejectedValue(new Error("unexpected generation"));
    const outbound = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("unexpected request"));
    const schedules = await import("@/lib/agents/schedule");
    const materialise = vi
      .spyOn(schedules, "materialiseDueSchedules")
      .mockResolvedValue({ created: 0, advanced: 0, skipped: 0 });
    try {
      assert.equal((await GET(new Request(endpoint))).status, 401);
      // Simulate a debit committed just before the crash. The provider never runs.
      // Exercise the production credit methods using only a new loopback CI database.
      const ledger = inQueueGate ? await import("@/lib/saas/credits") : null;
      const debit = {
        organizationId: ORG_A,
        credits: 10,
        key: `spend:${original.id}`,
        reference: taskId,
      };
      if (ledger) {
        const { adminUrl } = await createGateQueueDatabase(
          "zooka_recovery_ledger_test"
        );
        const fixture = postgres(adminUrl, { max: 1 });
        try {
          await fixture.unsafe(
            'CREATE TABLE "User" (id uuid primary key); CREATE TABLE "Organization" (id uuid primary key);'
          );
          await fixture.unsafe(
            readFileSync(
              join(
                process.cwd(),
                "lib/db/migrations/pending/0077_credit_ledger.sql"
              ),
              "utf8"
            )
          );
          await fixture`insert into "Organization" (id) values (${ORG_A})`;
        } finally {
          await fixture.end();
        }
        const { useCreditsDatabase: configureCreditsDatabase } = ledger;
        configureCreditsDatabase(adminUrl);
        assert.ok(
          (
            await ledger.grantCredits({
              organizationId: ORG_A,
              credits: 100,
              key: `topup:${original.id}`,
            })
          ).ok
        );
        const first = await ledger.spendCredits(debit);
        assert.ok(first.ok && !first.duplicate && first.balance === 90);
      }
      for (const reclaimed of [1, 0]) {
        const response = await GET(
          new Request(endpoint, {
            headers: { authorization: `Bearer ${token}` },
          })
        );
        assert.equal(response.status, 200);
        const { result: pass } = await response.json();
        if (ledger) {
          const replay = await ledger.spendCredits(debit);
          assert.ok(replay.ok && replay.duplicate && replay.balance === 90);
          assert.equal(await ledger.creditBalance(ORG_A), 90);
        }
        assert.equal(pass.ran, true);
        assert.equal(pass.reclaimed, reclaimed);
        assert.equal(pass.attempted, 0);
        assert.deepEqual(pass.outcomes, []);
        const [task] = await admin`select status from "AgentTask"
          where id=${taskId} and "organizationId"=${ORG_A}`;
        assert.equal(task.status, "failed");
        const attempts = await admin`select id, status, error, "leaseExpiresAt"
          from "AgentExecution" where "taskId"=${taskId}`;
        assert.equal(attempts.length, 1);
        assert.equal(attempts[0].id, original.id);
        assert.equal(attempts[0].status, "timed_out");
        assert.equal(attempts[0].error, "lease_expired");
        assert.equal(attempts[0].leaseExpiresAt, null);
        assert.equal(generate.mock.calls.length, 0);
        assert.equal(outbound.mock.calls.length, 0);
      }
    } finally {
      materialise.mockRestore();
      outbound.mockRestore();
      generate.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  test("every pass is recorded, so an idle queue can be explained", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 1);
    const result = await runScheduler({
      batchSize: 1,
      globalLimit: 2,
      perOrganizationLimit: 1,
      fetchImpl: okFetch,
    });
    const [row] =
      await admin`select status, "claimedCount", detail from "SchedulerRun" where id = ${String(result.schedulerRunId)}`;
    assert.ok(["finished", "idle"].includes(row.status));
    assert.equal(row.claimedCount, 1);
    assert.ok(row.detail);
  });

  test("an unauthorised tool is refused for every task and the pass still finishes", async () => {
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentTask"`;
    await queue(ORG_A, 1, { tool: "sql_execute" });
    const result = await runScheduler({
      batchSize: 2,
      globalLimit: 2,
      perOrganizationLimit: 2,
      tool: "sql_execute",
      fetchImpl: okFetch,
    });
    assert.equal(result.attempted, 1);
    assert.equal(result.outcomes[0].error, "tool_not_authorized");
    const [row] =
      await admin`select status from "SchedulerRun" where id = ${String(result.schedulerRunId)}`;
    assert.equal(row.status, "finished");
  });

  test.each([false, true])(
    "21-row backlog drains eligible tasks once (schedule failure: %s)",
    async (failure) => {
      await admin`delete from "SchedulerRun"`;
      await admin`delete from "AgentExecution"`;
      await admin`delete from "AgentDecision"`;
      await admin`delete from "AgentApproval"`;
      await admin`delete from "AgentTask"`;
      const scheduleId = randomUUID();
      await admin`insert into "AgentSchedule"
        (id, "organizationId", "actorUserId", title, instruction, tool, "cronExpression", "nextRunAt")
        values (${scheduleId}, ${ORG_A}, ${nativeTaskUser(ORG_A)},
          'due schedule', 'inspect', 'workspace_readiness_inspect', '0 * * * *', now() - interval '2 minutes')`;
      const schedules = await import("@/lib/agents/schedule");
      const materialise = vi.spyOn(schedules, "materialiseDueSchedules");
      if (failure) {
        materialise.mockRejectedValue(new Error("simulated schedule outage"));
      } else {
        materialise.mockResolvedValue({ created: 0, advanced: 0, skipped: 0 });
      }
      try {
        const held = await queue(ORG_A, 5);
        for (const task of held) {
          await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status) values (${task}, ${ORG_A}, 'held', 'pending')`;
        }
        const eligible = [
          ...(await queue(ORG_A, 8)),
          ...(await queue(ORG_B, 8)),
        ];
        await admin`update "AgentTask" set "createdAt" = now() - interval '15 minutes'`;
        const observed = new Set<string>();
        const config = {
          batchSize: 1,
          globalLimit: 1,
          perOrganizationLimit: 1,
          fetchImpl: okFetch,
        };
        for (let i = 0; i < 16; i++) {
          const result = await runScheduler(config);
          assert.equal(result.attempted, 1);
          assert.equal(result.succeeded, 1, JSON.stringify(result.outcomes));
          const id = result.outcomes[0].taskId;
          assert.ok(eligible.includes(id) && !observed.has(id));
          observed.add(id);
        }
        assert.equal((await runScheduler(config)).attempted, 0);
        assert.equal(
          materialise.mock.calls.filter(
            ([args]) => args?.scheduleId === scheduleId
          ).length,
          17
        );
        const rows = await admin`select t.id,t.status,count(e.id)::int n,
        count(e.id) filter (where e."organizationId"=t."organizationId" and e.status='succeeded')::int ok
        from "AgentTask" t left join "AgentExecution" e on e."taskId"=t.id group by t.id`;
        assert.equal(rows.length, 21);
        for (const row of rows) {
          const waiting = held.includes(row.id);
          assert.equal(row.status, waiting ? "pending" : "completed");
          assert.equal(row.n, waiting ? 0 : 1);
          assert.equal(row.ok, row.n);
        }
        const [count] =
          await admin`select count(*)::int n from "AgentApproval" where status='pending'`;
        assert.equal(count.n, 5);
        const runs = await admin`select detail from "SchedulerRun"`;
        assert.equal(runs.length, 17);
        for (const run of runs) {
          assert.equal(
            run.detail.materialiseError,
            failure ? "schedule_materialisation_failed" : null
          );
        }
      } finally {
        materialise.mockRestore();
        await admin`delete from "AgentSchedule" where id=${scheduleId}`;
      }
    },
    90_000
  );
});
