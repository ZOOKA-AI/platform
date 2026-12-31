import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, test, vi } from "vitest";
import { assertNativeFixtureIntegrity } from "../helpers/native-fixture-integrity";
import {
  nativeTaskBilling,
  nativeTaskUser,
  seedNativePersonalToken,
  seedNativeTaskActors,
} from "../helpers/native-task-actors";

/**
 * One atomic admission for every in-app start (independent review of #584, 13 Dec 2026).
 *
 * The previous chat path counted running rows and then started, so two starts for different tasks
 * could both read one running and both go ahead: a limit of two ended with three. These tests run
 * the decision on a real PostgreSQL server, with distinct tasks started at the same moment, under
 * both tenant modes.
 */

const shared = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("server-only", () => ({}));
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
      if (!shared.db) {
        throw new Error(
          "shared connection used: the request escaped its tenant scope"
        );
      }
      return shared.db;
    },
  };
});

import { admittedStep, admitWorkspaceRun } from "@/lib/agents/admission";
import { createTask, startExecution } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OWNER = nativeTaskUser(ORG);

let admin: ReturnType<typeof postgres>;
let sharedClient: ReturnType<typeof postgres> | null = null;

function configureSharedPool() {
  // Four contenders can hold claim transactions at once. Leave room for authentication.
  sharedClient ??= postgres(ADMIN as string, { max: 5 });
  shared.db = drizzle(sharedClient);
}

function githubResponse(input: unknown) {
  const url = input instanceof Request ? input.url : String(input);
  const repo = {
    full_name: "zooka-ai/chatbot",
    private: false,
    default_branch: "main",
    size: 10,
  };
  if (
    url.includes("/user/repos") ||
    url.includes("/installation/repositories")
  ) {
    return Response.json({ repositories: [repo] });
  }
  if (url.includes("/repos/zooka-ai/chatbot")) {
    return Response.json(repo);
  }
  return Response.json({}, { status: 404 });
}

async function pending(
  count: number,
  payload: Record<string, unknown> | null = null
) {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = await withCommanderScope(
      ORG,
      () =>
        createTask({
          organizationId: ORG,
          title: `admission ${i}`,
          instruction: "inspect",
          createdBy: "owner",
          actorUserId: OWNER,
          payload,
        }),
      OWNER
    );
    ids.push(row.id);
  }
  return ids;
}

async function seedRunning(count: number) {
  for (const id of await pending(count)) {
    await admin`update "AgentTask" set status = 'in_progress' where id = ${id}`;
    await admin`insert into "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt")
                values (${id}, ${ORG}, ${AGENT}, 'workspace_readiness_inspect', 1, 'running', now() + interval '5 minutes')`;
  }
}

async function runningCount() {
  const [row] =
    await admin`select count(*)::int as n from "AgentExecution" where "organizationId" = ${ORG} and status = 'running'`;
  return row.n as number;
}

/** Three tasks contend for admission while the first keeps its claim open. */
async function raceThree(limit: number) {
  const ids = await pending(3);
  const step = admittedStep(ORG, OWNER);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const starts: boolean[] = [];
  const attempts = Promise.allSettled(
    ids.map((taskId) =>
      step(async () => {
        if (!(await admitWorkspaceRun(ORG, limit))) {
          return false;
        }
        const started = await startExecution({
          organizationId: ORG,
          taskId,
          agentId: AGENT,
          tool: "workspace_readiness_inspect",
          attempt: 1,
          leaseDurationMs: 300_000,
        });
        starts.push(started.ok);
        await gate;
        return true;
      })
    )
  );
  let waiting = 0;
  let heldStarts: boolean[];
  try {
    const deadline = Date.now() + 15_000;
    do {
      const [row] = await admin<{ waiting: number }[]>`
        with admission as (select hashtextextended(${`zooka:agent-admission:${ORG}`}, 0) as key)
        select count(*)::int as waiting from pg_locks, admission
        where locktype='advisory' and not granted and objsubid=1
          and database=(select oid from pg_database where datname=current_database())
          and classid::bigint=((key >> 32) & 4294967295)
          and objid::bigint=(key & 4294967295)`;
      waiting = row.waiting;
      if (waiting === 2 && starts.length > 0) {
        break;
      }
      await delay(25);
    } while (Date.now() < deadline);
    heldStarts = [...starts];
  } finally {
    release();
    await attempts;
  }
  const results = (await attempts).map((result) => {
    if (result.status === "rejected") {
      throw result.reason;
    }
    return result.value;
  });
  return {
    admitted: results.filter(Boolean).length,
    starts,
    waiting,
    heldStarts,
  };
}

describe.skipIf(!ready)("workspace admission", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    process.env.DATABASE_URL_PLATFORM = ADMIN as string;
    process.env.DATABASE_URL_SERVICE = ADMIN as string;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    admin = postgres(ADMIN as string, { max: 2 });
    await admin.unsafe("select pg_advisory_lock(727272)");
    await assertNativeFixtureIntegrity(admin);
    await admin`delete from "AgentExecution" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentTask" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentIdentity" where id = ${AGENT}`;
    await seedNativeTaskActors(admin, [ORG]);
    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values (${AGENT}, 'admission-agent', 'Admission', 'worker', 'hc', ${ORG}, ${JSON.stringify(["workspace_readiness_inspect"])}::text::json)`;
  }, 120_000);

  beforeEach(async () => {
    await admin`delete from "AgentExecution" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentTask" where "organizationId" = ${ORG}`;
    await seedNativePersonalToken(admin, ORG);
  });

  afterAll(async () => {
    if (!admin) {
      return;
    }
    await admin`delete from "AgentExecution" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentTask" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentIdentity" where id = ${AGENT}`;
    await admin.unsafe("select pg_advisory_unlock(727272)");
    await admin.end();
    await sharedClient?.end();
  });

  test("tenant scope on: three distinct tasks race for one free place and exactly one starts", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    shared.db = null;
    await seedRunning(1);
    const { admitted, starts, waiting, heldStarts } = await raceThree(2);
    assert.equal(waiting, 2, "both contenders wait on the admission lock");
    assert.deepEqual(heldStarts, [true], "the first claim is open");
    assert.deepEqual(starts, [true]);
    assert.equal(admitted, 1);
    assert.equal(await runningCount(), 2);
  });

  test("tenant scope off: the step is still one transaction, so the same race admits exactly one", async () => {
    process.env.TENANT_RLS_ENABLED = "off";
    configureSharedPool();
    try {
      await seedRunning(1);
      const { admitted, starts, waiting, heldStarts } = await raceThree(2);
      assert.equal(waiting, 2, "both contenders wait on the admission lock");
      assert.deepEqual(heldStarts, [true], "the first claim is open");
      assert.deepEqual(starts, [true]);
      assert.equal(admitted, 1);
      assert.equal(await runningCount(), 2);
    } finally {
      shared.db = null;
      process.env.TENANT_RLS_ENABLED = "on";
    }
  });

  test("a full workspace: runOwnedTask leaves the task pending and starts nothing", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.SCHEDULER_PER_ORG_LIMIT = "2";
    shared.db = null;
    await seedRunning(2);
    const [taskId] = await pending(1, { tool: "workspace_readiness_inspect" });
    const { runOwnedTask } = await import("@/lib/agents/run-owned-task");
    const outcome = await runOwnedTask(ORG, taskId, OWNER);
    assert.equal(
      (outcome as { error?: string }).error,
      "workspace_at_capacity"
    );
    const [row] =
      await admin`select status from "AgentTask" where id = ${taskId}`;
    assert.equal(row.status, "pending");
    assert.equal(await runningCount(), 2);
  });

  test.each(["on", "off"])(
    "self-host capacity and retry, tenant scope %s",
    async (mode) => {
      const { candidateReader, executeWorkerTask } = await import(
        "../../scripts/selfhost/execute-worker-task"
      );
      vi.stubEnv("TENANT_RLS_ENABLED", mode);
      vi.stubEnv("SCHEDULER_PER_ORG_LIMIT", "2");
      vi.stubEnv("WORKER_ALLOW_SHARED_CREDENTIAL", "0");
      vi.stubEnv("WORKER_GITHUB_ALLOWED_REPOS", "zooka-ai/chatbot");
      const tool = "github_repo_inspect";
      const request = vi.fn(async (url: unknown) => githubResponse(url));
      vi.stubGlobal("fetch", request);
      if (mode === "off") {
        configureSharedPool();
      }
      try {
        await admin`update "AgentIdentity" set scopes='["task:claim","task:report"]',
        "allowedTools"='["github_repo_inspect"]' where id=${AGENT}`;
        await seedRunning(2);
        const [id, held] = await pending(2, { tool, repo: "zooka-ai/chatbot" });
        const log = vi.fn();
        const run = (taskId: string) =>
          executeWorkerTask(
            { id: taskId, organizationId: ORG },
            admin,
            tool,
            log
          );
        await run(id);
        assert.equal(
          log.mock.calls.at(-1)?.[1].reason,
          "workspace_at_capacity",
          JSON.stringify(log.mock.calls)
        );
        assert.equal(await runningCount(), 2);
        assert.equal(request.mock.calls.length, 0);
        await admin`update "AgentExecution" set status='succeeded' where id=(select id from "AgentExecution" where "organizationId"=${ORG} limit 1)`;
        await admin`update "AgentTask" set "approvalRequired"=true where id=${held}`;
        await admin`update "AgentTask" set "createdAt"=now() - interval '1 hour' where id=${held}`;
        const next = candidateReader(admin, tool);
        assert.equal((await next(1))[0].id, held);
        await run(held);
        assert.equal(request.mock.calls.length, 0);
        const approvals =
          await admin`select status from "AgentApproval" where "organizationId"=${ORG} and "taskId"=${held}`;
        assert.deepEqual(
          approvals.map((row) => row.status),
          ["pending"]
        );
        const waiting =
          await admin`select id from "AgentTask" where id in (${id},${held}) and status='pending'
        and not exists(select 1 from "AgentExecution" where "taskId"="AgentTask".id)`;
        assert.equal(waiting.length, 2, JSON.stringify(log.mock.calls));
        assert.equal((await next(1))[0].id, id);
        await executeWorkerTask(
          { id, organizationId: "44444444-4444-4444-8444-444444444444" },
          admin,
          tool,
          log
        );
        assert.equal(request.mock.calls.length, 0);
        await run(id);
        assert.equal((await next(1))[0].id, held);
        const rows =
          await admin`select status from "AgentExecution" where "taskId" in (${id},${held})`;
        assert.deepEqual(
          rows.map((r) => r.status),
          ["succeeded"],
          JSON.stringify(log.mock.calls)
        );
        assert.ok(request.mock.calls.length > 0);
      } finally {
        shared.db = null;
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        await admin`update "AgentIdentity" set scopes='[]', "allowedTools"='["workspace_readiness_inspect"]' where id=${AGENT}`;
      }
    }
  );

  test.each(["on", "off"])(
    "HTTP FIFO, latest approval and admission with tenant scope %s",
    async (mode) => {
      const { POST } = await import("@/app/api/agents/worker/route");
      const { createHash, randomUUID } = await import("node:crypto");
      const key = randomUUID();
      const hash = createHash("sha256").update(key).digest("hex");
      const tool = "github_repo_inspect";
      const post = async (taskId?: string, token = key) => {
        const res = await POST(
          new Request("https://example.test/api/agents/worker", {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ tool, taskId }),
          })
        );
        return { status: res.status, body: await res.json() };
      };
      vi.stubEnv("TENANT_RLS_ENABLED", mode);
      vi.stubEnv("SCHEDULER_PER_ORG_LIMIT", "2");
      vi.stubEnv("WORKER_ALLOW_SHARED_CREDENTIAL", "0");
      vi.stubEnv("WORKER_GITHUB_ALLOWED_REPOS", "zooka-ai/chatbot");
      configureSharedPool();
      const visibleClaims: boolean[] = [];
      const request = vi.fn(async (url: unknown) => {
        const [row] = await admin`select pg_try_advisory_xact_lock(
        hashtextextended(${`zooka:agent-admission:${ORG}`}, 0)) as released,
        (select count(*) from "AgentExecution" where "organizationId"=${ORG} and status='running')::int as n`;
        visibleClaims.push(row.released && row.n === 2);
        return githubResponse(url);
      });
      vi.stubGlobal("fetch", request);
      try {
        await admin`update "AgentIdentity" set "keyHash"=${hash}, scopes='["task:claim"]',
        "allowedTools"='["github_repo_inspect"]' where id=${AGENT}`;
        assert.equal((await post(undefined, randomUUID())).status, 401);
        assert.equal((await post()).status, 403);
        await admin`update "AgentIdentity" set scopes='["task:claim","task:report"]' where id=${AGENT}`;
        assert.equal((await post()).body.reason, "queue_empty");
        await seedRunning(2);
        const [held, wrong, other, first, a, b, explicit] = await pending(7, {
          tool,
          repo: "zooka-ai/chatbot",
        });
        const [latestPending, latestRejected] = await pending(2, {
          tool,
          repo: "zooka-ai/chatbot",
        });
        await admin`insert into "AgentApproval" ("taskId","organizationId",reason,status) values (${held},${ORG},'hold','pending')`;
        // FIFO and explicit claims both see an old pending request superseded by approval.
        // With equal timestamps the larger UUID wins. Otherwise the newer row has the smaller UUID.
        for (const [taskId, latest, tie] of [
          [first, "approved", false],
          [explicit, "approved", true],
          [latestPending, "pending", true],
          [latestRejected, "rejected", false],
        ] as const) {
          const [low, high] = [randomUUID(), randomUUID()].sort();
          const prior = latest === "approved" ? "pending" : "approved";
          await admin`update "AgentTask" set "approvalRequired"=true where id=${taskId}`;
          await admin`insert into "AgentApproval" (id,"taskId","organizationId",reason,status,"createdAt")
          values (${tie ? low : high},${taskId},${ORG},'prior',${prior},now() - ${tie ? 0 : 1}::int * interval '1 hour'),
                 (${tie ? high : low},${taskId},${ORG},'latest',${latest},now())`;
        }
        await admin`update "AgentTask" set "approvalRequired"=true, payload='{"tool":"load_skill"}' where id=${wrong}`;
        await admin`update "AgentTask" set "approvalRequired"=true, environment='preview' where id=${other}`;
        await admin`update "AgentTask" set "createdAt"=now() + interval '1 hour' where id in (${a},${b})`;
        for (const unavailable of [
          held,
          wrong,
          other,
          latestPending,
          latestRejected,
          randomUUID(),
        ]) {
          assert.equal(
            (await post(unavailable)).body.error,
            "task_unavailable"
          );
        }
        const refusal = await post();
        assert.equal(refusal.status, 409, JSON.stringify(refusal.body));
        assert.equal(refusal.body.execution, null);
        assert.equal(refusal.body.outcome.error, "workspace_at_capacity");
        assert.equal(refusal.body.outcome.taskId, first);
        assert.equal(request.mock.calls.length, 0);
        assert.equal(await runningCount(), 2);
        await admin`update "AgentExecution" set status='succeeded' where id=(select id from "AgentExecution" where "organizationId"=${ORG} limit 1)`;
        // A manual gate has no approval row until the first admitted poll.
        // Target the newer task explicitly, then let FIFO select the older one.
        const [fifoGate, namedGate] = await pending(2, {
          tool,
          repo: "zooka-ai/chatbot",
        });
        await admin`update "AgentTask" set "approvalRequired"=true where id in (${fifoGate},${namedGate})`;
        await admin`update "AgentTask" set "createdAt"=now() - interval '1 hour' where id=${fifoGate}`;
        for (const id of [namedGate, fifoGate]) {
          const result = await post(id === namedGate ? id : undefined);
          assert.equal(result.status, 409);
          assert.equal(result.body.outcome.taskId, id);
          assert.equal(result.body.outcome.error, "approval_required");
          assert.equal(result.body.outcome.executionId, null);
          assert.equal(result.body.execution, null);
          assert.equal((await post(id)).body.error, "task_unavailable");
        }
        assert.equal(request.mock.calls.length, 0);
        assert.equal(await runningCount(), 1);
        for (const expected of [explicit, first, ...[a, b].sort()]) {
          const result = await post(
            expected === explicit ? explicit : undefined
          );
          assert.equal(result.status, 200, JSON.stringify(result.body));
          assert.equal(result.body.outcome.taskId, expected);
          assert.equal(result.body.execution.status, "succeeded");
        }
        assert.equal((await post()).body.reason, "queue_empty");
        assert.ok(visibleClaims.length >= 4 && visibleClaims.every(Boolean));
        const rows =
          await admin`select "taskId" from "AgentExecution" where "organizationId"=${ORG} and tool=${tool}`;
        assert.deepEqual(
          rows.map((r) => r.taskId).sort(),
          [first, a, b, explicit].sort()
        );
        const waiting =
          await admin`select id from "AgentTask" where id in (${held},${latestPending},${latestRejected}) and status='pending'`;
        assert.equal(waiting.length, 3);
        const approvals =
          await admin`select a."taskId", a.status, a."requestedBy", a."organizationId",
            t.status as task_status, e.id as execution
          from "AgentApproval" a join "AgentTask" t on t.id=a."taskId"
          left join "AgentExecution" e on e."taskId"=t.id
          where a."taskId" in (${fifoGate},${namedGate},${wrong},${other})`;
        assert.deepEqual(
          approvals.map((row) => row.taskId).sort(),
          [fifoGate, namedGate].sort()
        );
        for (const row of approvals) {
          assert.equal(row.organizationId, ORG);
          assert.equal(row.requestedBy, AGENT);
          assert.equal(row.status, "pending");
          assert.equal(row.task_status, "pending");
          assert.equal(row.execution, null);
        }
      } finally {
        shared.db = null;
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        await admin`delete from "AgentApproval" where "organizationId"=${ORG}`;
        await admin`update "AgentIdentity" set "keyHash"='hc', scopes='[]', "allowedTools"='["workspace_readiness_inspect"]' where id=${AGENT}`;
      }
    }
  );

  test.each(["on", "off"])(
    "scheduler, owner, HTTP and self-host race for one free place, tenant scope %s",
    async (mode) => {
      const { createHash, randomUUID } = await import("node:crypto");
      const { runScheduler } = await import("@/lib/agents/scheduler");
      const { runOwnedTask } = await import("@/lib/agents/run-owned-task");
      const { POST } = await import("@/app/api/agents/worker/route");
      const { executeWorkerTask } = await import(
        "../../scripts/selfhost/execute-worker-task"
      );
      const schedules = await import("@/lib/agents/schedule");
      const materialise = vi
        .spyOn(schedules, "materialiseDueSchedules")
        .mockResolvedValue({ created: 0, advanced: 0, skipped: 0 });
      const key = randomUUID();
      const hash = createHash("sha256").update(key).digest("hex");
      const tool = "github_repo_inspect";
      const log = vi.fn();
      vi.stubEnv("DATABASE_URL_PLATFORM", ADMIN as string);
      vi.stubEnv("TENANT_RLS_ENABLED", mode);
      vi.stubEnv("SCHEDULER_PER_ORG_LIMIT", "2");
      vi.stubEnv("WORKER_ALLOW_SHARED_CREDENTIAL", "1");
      vi.stubEnv("GITHUB_ACCESS_TOKEN", `ghp_${"a".repeat(36)}`);
      vi.stubEnv("WORKER_GITHUB_ALLOWED_REPOS", "zooka-ai/chatbot");
      configureSharedPool();

      // Hold the winner at tool I/O until the other three have returned their decisions.
      let finish!: () => void;
      const hold = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const request = vi.fn(async (url: unknown) => {
        await hold;
        return githubResponse(url);
      });
      vi.stubGlobal("fetch", request);
      let settled = 0;
      let results: Promise<PromiseSettledResult<string>[]> = Promise.resolve(
        []
      );
      try {
        await admin`update "AgentIdentity" set "keyHash"=${hash}, scopes='["task:claim","task:report"]',
        "allowedTools"='["github_repo_inspect"]' where id=${AGENT}`;
        await seedRunning(1);
        const [scheduled, owned, http, self] = await pending(4, {
          tool,
          repo: "zooka-ai/chatbot",
        });
        await admin`update "AgentTask" set "createdAt"=now() - interval '1 hour' where id=${scheduled}`;

        // Block all four real admissions on the workspace lock before releasing them together.
        // This also prevents a late scheduler pass from seeing an already full workspace.
        await admin.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(hashtextextended(${`zooka:agent-admission:${ORG}`}, 0))`;
          const attempts: Promise<string>[] = [
            runScheduler({
              organizationId: ORG,
              perOrganizationLimit: 2,
              globalLimit: 1000,
              batchSize: 1,
              fetchImpl: globalThis.fetch,
            }).then(({ outcomes }) => {
              assert.deepEqual(
                outcomes.map((o) => o.taskId),
                [scheduled]
              );
              return outcomes[0].error ?? outcomes[0].status;
            }),
            runOwnedTask(ORG, owned).then((o) => o.error ?? o.status),
            POST(
              new Request("https://example.test/api/agents/worker", {
                method: "POST",
                headers: {
                  authorization: `Bearer ${key}`,
                  "content-type": "application/json",
                },
                body: JSON.stringify({ tool, taskId: http }),
              })
            ).then(async (response) => {
              const { outcome, execution } = await response.json();
              assert.equal(outcome.taskId, http);
              if (outcome.error === "workspace_at_capacity") {
                assert.equal(response.status, 409);
                assert.equal(execution, null);
              } else {
                assert.equal(response.status, 200);
                assert.equal(execution.status, "succeeded");
              }
              return outcome.error ?? outcome.status;
            }),
            executeWorkerTask(
              { id: self, organizationId: ORG },
              admin,
              tool,
              log
            ).then(() => {
              const detail = log.mock.calls.at(-1)?.[1];
              assert.equal(detail.taskId, self);
              return detail.reason ?? detail.status;
            }),
          ];
          results = Promise.allSettled(
            attempts.map((attempt) =>
              attempt.finally(() => {
                settled += 1;
              })
            )
          );
          await vi.waitFor(
            async () => {
              const [waiting] =
                await tx`select count(*)::int as n from pg_locks holder
            join pg_locks waiter using (locktype, database, classid, objid, objsubid)
            where holder.pid=pg_backend_pid() and holder.locktype='advisory'
              and holder.objsubid=1 and ((holder.classid::bigint << 32) | holder.objid::bigint)
                = hashtextextended(${`zooka:agent-admission:${ORG}`}, 0)
              and holder.granted and not waiter.granted`;
              assert.equal(waiting.n, 4);
            },
            { timeout: 7000, interval: 20 }
          );
        });
        await vi.waitFor(
          () => {
            assert.ok(request.mock.calls.length > 0);
            assert.equal(settled, 3);
          },
          { timeout: 5000, interval: 20 }
        );
        assert.equal(await runningCount(), 2);
        finish();
        const outcomes = (await results).map((result) => {
          if (result.status === "rejected") {
            throw result.reason;
          }
          return result.value;
        });
        assert.deepEqual(outcomes.sort(), [
          "completed",
          "workspace_at_capacity",
          "workspace_at_capacity",
          "workspace_at_capacity",
        ]);
        const rows =
          await admin`select t.status, e.status as execution from "AgentTask" t
        left join "AgentExecution" e on e."taskId"=t.id
        where t."organizationId"=${ORG} and t.id in (${scheduled},${owned},${http},${self})`;
        assert.equal(rows.length, 4);
        assert.equal(
          rows.filter(
            (r) => r.status === "completed" && r.execution === "succeeded"
          ).length,
          1
        );
        assert.equal(
          rows.filter((r) => r.status === "pending" && r.execution === null)
            .length,
          3
        );
        assert.equal(await runningCount(), 1);
      } finally {
        finish();
        await results;
        materialise.mockRestore();
        shared.db = null;
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        await admin`update "AgentIdentity" set "keyHash"='hc', scopes='[]', "allowedTools"='["workspace_readiness_inspect"]' where id=${AGENT}`;
      }
    },
    30_000
  );
});
