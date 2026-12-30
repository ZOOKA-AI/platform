import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql as dbSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { applyTaskActorFixture } from "../helpers/task-actor-schema";

const state = vi.hoisted(() => ({
  db: null as unknown,
  pg: null as PGlite | null,
  agent: { id: "agent", organizationId: "workspace-a" } as object | null,
  materialiseDueSchedules: vi.fn(),
  schedules: [] as Array<{
    id: string;
    organizationId: string;
    actorUserId: string | null;
  }>,
  runTask: vi.fn(),
  scopes: [] as string[],
  actors: [] as (string | null)[],
  failedRunError: null as unknown,
  terminalDetail: null as unknown,
  failQueueScan: false,
  failRunInsert: false,
  unlock: vi.fn(),
  reclaim: vi.fn(),
  reporting: false,
  platformCursorReads: 0,
  reportingRead: vi.fn(),
}));

vi.mock("@/lib/db/service-client", () => ({
  serviceConnectionAvailable: () => state.reporting,
  serviceDb: () => ({ execute: state.reportingRead }),
}));

vi.mock("@/lib/db/queries", () => ({
  // The flag-off queue reader needs a transaction, never direct shared reads or writes.
  db: {
    async transaction(work: (tx: unknown) => Promise<unknown>) {
      if (!state.pg) {
        throw new Error("test database not initialized");
      }
      return drizzle(state.pg).transaction(async (tx) => {
        const value = await work(tx);
        const { rows } = await tx.execute<{ org: string }>(
          dbSql`select current_setting('app.organization_id', true) as org`
        );
        state.scopes.push(rows[0].org);
        return value;
      });
    },
  },
}));
vi.mock("@/lib/agents/command-center", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/command-center")>()),
  agentIdentityForTask: async () => state.agent,
  firstAgentIdentityWithTool: async () => state.agent,
}));
vi.mock("@/lib/agents/commander-scope", async () => {
  const { runWithCommanderDb } = await import("@/lib/db/tenant-context");
  return {
    withCommanderScope: (
      organizationId: string,
      work: () => Promise<unknown>,
      userId: string | null = null
    ) => {
      state.scopes.push(organizationId);
      state.actors.push(userId);
      return runWithCommanderDb(state.db, work);
    },
  };
});
vi.mock("@/lib/agents/worker", () => ({
  runTask: state.runTask,
  WORKER_TOOLS: { github_repo_inspect: {}, workspace_readiness_inspect: {} },
}));
vi.mock("@/lib/agents/worker-lease", () => ({
  reclaimExpiredLeases: state.reclaim,
}));
vi.mock("@/lib/agents/schedule", () => ({
  materialiseDueSchedules: state.materialiseDueSchedules,
}));
vi.mock("@/lib/db/platform-client", () => ({
  withPlatformClient: async (work: (sql: unknown) => Promise<unknown>) => {
    interface Fragment {
      strings: TemplateStringsArray;
      values: unknown[];
    }
    const isFragment = (value: unknown): value is Fragment =>
      Boolean(
        value &&
          typeof value === "object" &&
          "strings" in value &&
          "values" in value
      );
    // Inlines nested fragments (sql`...` inside sql`...`) and numbers the remaining parameters.
    const render = (fragment: Fragment, params: unknown[]): string =>
      fragment.strings.reduce((query, part, i) => {
        if (i === 0) {
          return part;
        }
        const value = fragment.values[i - 1];
        if (isFragment(value)) {
          return query + render(value, params) + part;
        }
        params.push(value);
        return `${query}$${params.length}${part}`;
      }, "");
    const execute = async (fragment: Fragment) => {
      const values: unknown[] = [];
      const text = render(fragment, values);
      if (text.includes("pg_advisory_unlock")) {
        state.unlock();
        return [];
      }
      if (text.includes('from "AgentExecution"')) {
        if (!state.pg) {
          throw new Error("test database not initialized");
        }
        return (await state.pg.query(text, values)).rows;
      }
      if (text.includes("pg_try_advisory_lock")) {
        return [{ ok: true }];
      }
      if (text.includes('insert into "SchedulerRun"')) {
        if (state.failRunInsert) {
          throw new Error("private_marker_must_not_escape");
        }
        return [{ id: "run" }];
      }
      if (text.includes('from "SchedulerRun"')) {
        state.platformCursorReads++;
        if (state.reporting) {
          throw new Error("no platform SELECT grant on detail");
        }
      }
      if (
        text.includes('update "SchedulerRun"') &&
        text.includes("status='failed'")
      ) {
        state.failedRunError = values[0];
        state.terminalDetail = values[1];
        return [];
      }
      if (
        text.includes('update "SchedulerRun"') &&
        text.includes("status='idle'")
      ) {
        state.terminalDetail = values[1];
        return [];
      }
      if (text.includes('from "AgentSchedule"')) {
        return state.schedules;
      }
      if (text.includes('from "AgentTask"')) {
        if (state.failQueueScan) {
          throw new Error("private_marker_must_not_escape");
        }
        if (!state.pg) {
          throw new Error("test database not initialized");
        }
        return (await state.pg.query(text, values)).rows;
      }
      return [];
    };
    const sql = Object.assign(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        // Nested SQL is rendered into the parent before the query is sent.
        const fragment = { strings, values };
        if (strings[0] === "" || strings[0].startsWith("and ")) {
          return fragment;
        }
        return execute(fragment);
      },
      { json: (value: unknown) => value }
    );
    return work(sql);
  },
}));

import { failPendingTask } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { runScheduler } from "@/lib/agents/scheduler";
import type { WorkerOutcome } from "@/lib/agents/worker";

const ORG_A = "workspace-a";
const ORG_B = "workspace-b";
const ACTOR = "aaaaaaaa-1111-4111-8111-111111111111";
let pg: PGlite;

beforeAll(async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  pg = new PGlite();
  state.pg = pg;
  await pg.exec(`CREATE TABLE "AgentExecution" (
    id text, "taskId" uuid, "organizationId" varchar(64), tool text, status text, "leaseExpiresAt" timestamptz
  )`);
  state.db = drizzle(pg);
  for (const name of [
    "0027_agent_command_center.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0038_schedule_and_agent_model.sql",
    "pending/0041_workspace_projects.sql",
  ]) {
    const migration = readFileSync(
      join(process.cwd(), "lib/db/migrations", name),
      "utf8"
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) {
        await pg.exec(statement);
      }
    }
  }
  await applyTaskActorFixture(pg);
});

beforeEach(async () => {
  await pg.exec('DELETE FROM "AgentTask"; DELETE FROM "AgentIdentity"');
  state.agent = { id: "agent", organizationId: ORG_A };
  state.scopes = [];
  state.actors = [];
  state.failedRunError = null;
  state.terminalDetail = null;
  state.failQueueScan = false;
  state.failRunInsert = false;
  state.unlock.mockReset();
  state.reclaim.mockReset().mockResolvedValue([]);
  await pg.exec('DELETE FROM "AgentExecution"');
  state.reporting = false;
  state.platformCursorReads = 0;
  state.reportingRead.mockReset();
  state.schedules = [];
  state.materialiseDueSchedules
    .mockReset()
    .mockResolvedValue({ created: 0, advanced: 0, skipped: 0 });
  state.runTask.mockReset();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

async function queue(
  organizationId = ORG_A,
  payload: Record<string, unknown> | null = null
) {
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO "AgentTask" ("organizationId", title, instruction, payload, "actorUserId")
     VALUES ($1, 'task', 'inspect', $2, $3) RETURNING id`,
    [organizationId, payload, ACTOR]
  );
  return rows[0].id;
}

async function taskRow(taskId: string) {
  const { rows } = await pg.query<{ status: string; evidence: string | null }>(
    'SELECT status, evidence FROM "AgentTask" WHERE id = $1',
    [taskId]
  );
  return rows[0];
}

function workerOutcome(
  taskId: string,
  overrides: Partial<WorkerOutcome> = {}
): WorkerOutcome {
  return {
    ok: false,
    taskId,
    executionId: null,
    status: "rejected",
    tool: "github_repo_inspect",
    error: "tool_not_assigned",
    ...overrides,
  };
}

test("an unclaimed legacy row cannot block the oldest runnable workspace", async () => {
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO "AgentTask" (title, instruction, "createdAt")
     VALUES ('legacy', 'inspect', '2000-01-01') RETURNING id`
  );
  const taskId = await queue();
  state.runTask.mockResolvedValueOnce(
    workerOutcome(taskId, { ok: true, status: "completed", error: undefined })
  );
  const result = await runScheduler({ globalLimit: 1, maxWorkspaceScan: 1 });
  expect(result.outcomes).toMatchObject([{ taskId, status: "completed" }]);
  expect(state.scopes).not.toContain("unclaimed");
  expect(await taskRow(rows[0].id)).toEqual({
    status: "pending",
    evidence: null,
  });
});

test("unclaimed leases cannot exhaust the repair window for real workspaces", async () => {
  const taskId = await queue();
  await pg.exec(`INSERT INTO "AgentExecution"
    SELECT i::text, gen_random_uuid(), 'unclaimed', 'read', 'running', now() - interval '1 minute'
    FROM generate_series(1, 50) AS i;
    INSERT INTO "AgentExecution" VALUES
    ('a', '${taskId}', 'workspace-a', 'read', 'running', now() - interval '1 minute')`);
  await runScheduler();
  expect(state.reclaim.mock.calls[0][1]).toEqual([
    {
      executionId: "a",
      taskId,
      organizationId: ORG_A,
      tool: "read",
      actorUserId: ACTOR,
    },
  ]);
});

test("a restricted platform resumes past a held workspace using only the reporting cursor", async () => {
  state.reporting = true;
  state.agent = { id: "agent", organizationId: ORG_B };
  const first = await queue();
  const second = await queue(ORG_B);
  await pg.query(
    `UPDATE "AgentTask" SET "createdAt" = '2000-01-01', "approvalRequired" = true WHERE id = $1`,
    [first]
  );
  await pg.exec(`CREATE TABLE public."SchedulerRun" (
      id text PRIMARY KEY, "startedAt" timestamp, status text, detail jsonb
    );
    INSERT INTO public."SchedulerRun" VALUES
      ('prior', '2000-01-01', 'finished',
        '{"queue":{"resumeAfter":{"oldest":"2000-01-01T00:00:00.000000","organizationId":"workspace-a"}}}'),
      ('failed', '2000-01-02', 'failed', '{}'),
      ('manual', '2000-01-03', 'finished', '{"config":{"organizationId":"workspace-a"}}')`);
  state.reportingRead.mockImplementation(async (query) => {
    const result = await drizzle(pg).execute(query);
    return result.rows;
  });
  state.runTask.mockResolvedValueOnce(
    workerOutcome(second, { ok: true, status: "completed", error: undefined })
  );
  try {
    const result = await runScheduler({ globalLimit: 1, maxWorkspaceScan: 1 });
    expect(state.platformCursorReads).toBe(0);
    expect(state.reportingRead).toHaveBeenCalledTimes(1);
    expect(result.outcomes).toMatchObject([{ taskId: second }]);
    expect((await taskRow(first))?.status).toBe("pending");
  } finally {
    await pg.exec('DROP TABLE public."SchedulerRun"');
  }
});

test("a schedule materialisation failure emits a fixed event and dispatches existing tasks", async () => {
  const taskId = await queue();
  state.schedules = [
    { id: "scheduled", organizationId: ORG_A, actorUserId: ACTOR },
  ];
  state.materialiseDueSchedules.mockRejectedValueOnce(
    new Error("schedule materialisation details")
  );
  state.runTask.mockResolvedValueOnce(
    workerOutcome(taskId, { ok: true, status: "completed", error: undefined })
  );
  const logError = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);

  try {
    const result = await runScheduler({ globalLimit: 1 });

    expect(result).toMatchObject({ ran: true, attempted: 1, succeeded: 1 });
    expect(result.outcomes).toMatchObject([{ taskId, status: "completed" }]);
    expect(logError.mock.calls).toEqual([
      [JSON.stringify({ event: "schedule_materialisation_failed" })],
    ]);
  } finally {
    logError.mockRestore();
  }
});

test("a refused oldest task leaves the queue so the next task runs on pass two", async () => {
  const taskA = await queue();
  const taskB = await queue();
  await pg.query(
    'UPDATE "AgentTask" SET "createdAt" = now() - interval \'1 minute\' WHERE id = $1',
    [taskA]
  );
  state.runTask.mockImplementationOnce(async () => workerOutcome(taskA));
  state.runTask.mockImplementationOnce(async () => {
    await pg.query(
      "UPDATE \"AgentTask\" SET status = 'completed' WHERE id = $1",
      [taskB]
    );
    return workerOutcome(taskB, {
      ok: true,
      status: "completed",
      executionId: "execution",
      error: undefined,
    });
  });

  // One task per pass, so the refusal of the oldest is what frees the next.
  const first = await runScheduler({ perOrganizationLimit: 1 });
  expect(first.outcomes[0]).toMatchObject({
    taskId: taskA,
    status: "rejected",
    error: "tool_not_assigned",
  });
  expect(await taskRow(taskA)).toEqual({
    status: "failed",
    evidence: "Rejected before claim: tool_not_assigned",
  });
  expect((await taskRow(taskB)).status).toBe("pending");

  const second = await runScheduler({ perOrganizationLimit: 1 });
  expect(second.outcomes[0]).toMatchObject({
    taskId: taskB,
    status: "completed",
  });
  expect((await taskRow(taskB)).status).toBe("completed");
  expect(state.runTask).toHaveBeenCalledTimes(2);
  expect(state.actors.every((userId) => userId === ACTOR)).toBe(true);
});

test.each([
  "owner_agent_unavailable",
  "no_agent_with_tool",
  "named_secret_not_supported",
])(
  "scheduler refusal %s marks the task failed inside its workspace scope",
  async (error) => {
    const taskId = await queue(
      ORG_A,
      error === "named_secret_not_supported" ? { secretName: "named" } : null
    );
    if (error === "owner_agent_unavailable") {
      const { rows } = await pg.query<{ id: string }>(
        `INSERT INTO "AgentIdentity" (slug, "displayName", role, "keyHash")
         VALUES ('disabled', 'Disabled', 'worker', 'hash') RETURNING id`
      );
      await pg.query(
        'UPDATE "AgentTask" SET "ownerAgentId" = $1 WHERE id = $2',
        [rows[0].id, taskId]
      );
    }
    if (error !== "named_secret_not_supported") {
      state.agent = null;
    }

    const result = await runScheduler({ organizationId: ORG_A });
    expect(result.outcomes[0]).toMatchObject({
      taskId,
      status: "rejected",
      error,
    });
    expect(await taskRow(taskId)).toEqual({
      status: "failed",
      evidence: `Rejected before claim: ${error}`,
    });
    // The queue reads legacy tasks and the stored actor's tasks in separate scopes.
    expect(state.scopes).toEqual([ORG_A, ORG_A, ORG_A, ORG_A, ORG_A]);
    expect(state.runTask).not.toHaveBeenCalled();
  }
);

test.each([
  "tool_not_authorized",
  "stored_probe_mismatch",
  "approval_rejected",
])("worker pre-claim rejection %s marks the task failed", async (error) => {
  const taskId = await queue();
  state.runTask.mockResolvedValue(workerOutcome(taskId, { error }));
  await runScheduler();
  expect(await taskRow(taskId)).toEqual({
    status: "failed",
    evidence: `Rejected before claim: ${error}`,
  });
  // The run itself opens its own short scope per step, so it adds no outer scope here.
  expect(state.scopes).toEqual([ORG_A, ORG_A, ORG_A, ORG_A, ORG_A]);
  const [, input] = state.runTask.mock.calls[0] as [
    unknown,
    { step?: unknown; admission?: unknown },
  ];
  expect(typeof input.step).toBe("function");
  expect(typeof input.admission).toBe("function");
});

test.each([
  { status: "rejected", error: "task_not_found" },
  { status: "awaiting_approval", error: "approval_required" },
  // claimTask reports a still-pending approval as a rejected claim; it must wait, not fail.
  { status: "rejected", error: "approval_required" },
  // lost a claim race / another worker holds the task: transient, not terminal.
  { status: "rejected", error: "task_not_claimable" },
  { status: "rejected", error: undefined },
  { status: "blocked", error: "retry_limit_reached" },
  { status: "completed", executionId: "execution", error: undefined },
  { status: "rejected", executionId: "execution" },
] satisfies Partial<WorkerOutcome>[])(
  "does not terminalize outcome $status / $error / $executionId",
  async (outcome) => {
    const taskId = await queue();
    state.runTask.mockResolvedValue(workerOutcome(taskId, outcome));
    await runScheduler();
    expect(await taskRow(taskId)).toEqual({
      status: "pending",
      evidence: null,
    });
    expect(state.scopes).toEqual([ORG_A, ORG_A, ORG_A, ORG_A]);
  }
);

test("the failure update cannot touch another workspace's task id", async () => {
  const taskId = await queue(ORG_B);
  await withCommanderScope(ORG_A, () =>
    failPendingTask({
      organizationId: ORG_A,
      taskId,
      reason: "tool_not_assigned",
    })
  );
  expect(await taskRow(taskId)).toEqual({ status: "pending", evidence: null });
});

test.each(["in_progress", "completed", "cancelled", "failed"])(
  "a rejection cannot overwrite a task that is already %s",
  async (status) => {
    const taskId = await queue();
    state.runTask.mockImplementation(async () => {
      await pg.query(
        "UPDATE \"AgentTask\" SET status = $1, evidence = 'existing' WHERE id = $2",
        [status, taskId]
      );
      return workerOutcome(taskId);
    });
    await runScheduler();
    expect(await taskRow(taskId)).toEqual({ status, evidence: "existing" });
  }
);

test("a dispatch that never settles is reported as timed out and the pass still finishes", async () => {
  const stuck = await queue(ORG_A);
  state.runTask.mockImplementation(() => Promise.race([]));
  const result = await runScheduler({
    batchSize: 1,
    globalLimit: 1,
    perOrganizationLimit: 1,
    dispatchTimeoutMs: 30,
  });
  expect(result.ran).toBe(true);
  expect(result.outcomes).toEqual([
    {
      taskId: stuck,
      organizationId: ORG_A,
      status: "error",
      error: "dispatch_timeout",
    },
  ]);
});

test("a worker exception is isolated to one outcome without leaking details", async () => {
  const taskId = await queue();
  state.runTask.mockRejectedValueOnce(
    new Error("private_marker_must_not_escape")
  );
  const result = await runScheduler();
  expect(result).toMatchObject({ ran: true, attempted: 1, failed: 1 });
  expect(result.outcomes).toEqual([
    {
      taskId,
      organizationId: ORG_A,
      status: "error",
      error: "dispatch_failed",
    },
  ]);
  expect(state.failedRunError).toBeNull();
});

test("scheduler stores and returns a fixed reason for database errors", async () => {
  await queue();
  state.failQueueScan = true;
  await expect(runScheduler()).rejects.toThrow(/^scheduler_execution_failed$/);
  expect(state.failedRunError).toBe("scheduler_execution_failed");
  expect(state.runTask).not.toHaveBeenCalled();
});

test("a failed workspace pass retains the scope without recording an exception", async () => {
  state.reclaim.mockRejectedValueOnce(new Error("private"));
  await expect(runScheduler({ organizationId: ORG_A })).rejects.toThrow(
    /^scheduler_execution_failed$/
  );
  expect(state.terminalDetail).toEqual({ config: { organizationId: ORG_A } });
});

test("a manual pass limits lease repair and due schedules to the owner's workspace", async () => {
  const taskId = await queue();
  await pg.exec(`INSERT INTO "AgentExecution"
    SELECT i::text, gen_random_uuid(), 'workspace-b', 'read', 'running', now() - interval '1 minute'
    FROM generate_series(1, 50) AS i;
    INSERT INTO "AgentExecution" VALUES
    ('a', '${taskId}', 'workspace-a', 'read', 'running', now() - interval '1 minute')`);
  state.runTask.mockResolvedValueOnce(
    workerOutcome(taskId, { ok: true, status: "completed", error: undefined })
  );
  state.schedules = [
    { id: "scheduled-a", organizationId: ORG_A, actorUserId: ACTOR },
  ];
  const result = await runScheduler({ organizationId: ORG_A });
  expect(result.attempted).toBe(1);
  expect(state.reclaim.mock.calls[0][1]).toEqual([
    {
      executionId: "a",
      taskId,
      organizationId: ORG_A,
      tool: "read",
      actorUserId: ACTOR,
    },
  ]);
  expect(state.materialiseDueSchedules).toHaveBeenCalledWith({
    organizationId: ORG_A,
    scheduleId: "scheduled-a",
    viewerUserId: ACTOR,
  });
  expect(state.unlock).toHaveBeenCalledTimes(1);
});

test("live and unleased work in other workspaces still consumes global capacity", async () => {
  await pg.exec(`INSERT INTO "AgentExecution" VALUES
    ('1', '00000000-0000-4000-8000-000000000011', 'workspace-b', 'read', 'running', now() + interval '1 minute'),
    ('2', '00000000-0000-4000-8000-000000000012', 'workspace-b', 'read', 'running', null)`);
  await queue();
  const result = await runScheduler({ organizationId: ORG_A, globalLimit: 2 });
  expect(result.reason).toBe("global_limit_reached");
  expect(state.terminalDetail).toMatchObject({
    config: { organizationId: ORG_A },
  });
  expect(state.runTask).not.toHaveBeenCalled();
});

test("the cron pass still repairs other workspaces and materialises every due schedule", async () => {
  const taskId = await queue(ORG_B);
  await pg.exec(`INSERT INTO "AgentExecution" VALUES
    ('b', '${taskId}', 'workspace-b', 'read', 'running', now() - interval '1 minute')`);
  state.schedules = [
    { id: "scheduled-b", organizationId: ORG_B, actorUserId: ACTOR },
  ];
  await runScheduler();
  expect(state.reclaim.mock.calls[0][1]).toHaveLength(1);
  expect(state.reclaim.mock.calls[0][1][0].organizationId).toBe(ORG_B);
  expect(state.materialiseDueSchedules).toHaveBeenCalledWith({
    organizationId: ORG_B,
    scheduleId: "scheduled-b",
    viewerUserId: ACTOR,
  });
});

test("a failed run insert releases the session lock and hides the driver error", async () => {
  state.failRunInsert = true;
  await expect(runScheduler()).rejects.toThrow(/^scheduler_execution_failed$/);
  expect(state.unlock).toHaveBeenCalledTimes(1);
  expect(state.failedRunError).toBeNull();
  expect(state.materialiseDueSchedules).not.toHaveBeenCalled();
});
