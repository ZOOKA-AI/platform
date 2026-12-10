import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { applyTaskActorFixture } from "../helpers/task-actor-schema";

const state = vi.hoisted(() => ({
  db: null as unknown,
  pg: null as PGlite | null,
  agent: { id: "agent", organizationId: "workspace-a" } as object | null,
  materialiseDueSchedules: vi.fn(),
  runTask: vi.fn(),
  scopes: [] as string[],
  actors: [] as Array<string | null>,
  schedules: [] as Array<{ id: string; organizationId: string; actorUserId: string }>,
}));

vi.mock("@/lib/db/queries", async () => {
  const { commanderActiveDb } = await import("@/lib/db/tenant-context");
  return {
  get db() {
    const active = commanderActiveDb();
    if (active) return active;
    throw new Error("task update escaped Commander scope");
  },
  };
});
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
  reclaimExpiredLeases: async () => [],
}));
vi.mock("@/lib/agents/schedule", () => ({
  materialiseDueSchedules: state.materialiseDueSchedules,
}));
vi.mock("@/lib/db/platform-client", () => ({
  withPlatformClient: async (work: (sql: unknown) => Promise<unknown>) => {
    const sql = Object.assign(
      async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.reduce(
          (query, part, i) => query + (i ? `$${i}` : "") + part,
          ""
        );
        if (text.includes("pg_try_advisory_lock")) {
          return [{ ok: true }];
        }
        if (text.includes('insert into "SchedulerRun"')) {
          return [{ id: "run" }];
        }
        if (text.includes('from "AgentSchedule"')) return state.schedules;
        if (text.includes('from "AgentTask"')) {
          if (!state.pg) {
            throw new Error("test database not initialized");
          }
          return (await state.pg.query(text, values)).rows;
        }
        return [];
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
  pg = new PGlite();
  state.pg = pg;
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
  state.schedules = [];
  state.materialiseDueSchedules
    .mockReset()
    .mockResolvedValue({ created: 0, advanced: 0, skipped: 0 });
  state.runTask.mockReset();
});

afterAll(async () => {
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

test("a schedule materialisation failure emits a fixed event and dispatches existing tasks", async () => {
  const taskId = await queue();
  state.schedules = [{ id: "scheduled", organizationId: ORG_A, actorUserId: ACTOR }];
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

  const first = await runScheduler();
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

  const second = await runScheduler();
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
    expect(state.scopes).toEqual([ORG_A, ORG_A, ORG_A]);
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
  expect(state.scopes).toEqual([ORG_A, ORG_A, ORG_A]);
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
    expect(state.scopes).toEqual([ORG_A, ORG_A]);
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
