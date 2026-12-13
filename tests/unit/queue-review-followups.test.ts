import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * Follow-ups to the review of the queue release (#582):
 * - the workspace queue works with tenant enforcement off and on;
 * - only the latest approval request of a task decides whether it waits;
 * - the chat path starts a run only while the workspace is under its running limit;
 * - a dispatch that never settles is cut off by a deadline.
 */

const state = vi.hoisted(() => ({
  db: null as unknown,
  sharedAllowed: false,
  runOwnedTask: vi.fn(),
  settled: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    if (!state.sharedAllowed) throw new Error("shared connection used while tenant enforcement is on");
    return state.db;
  },
}));
vi.mock("@/lib/agents/commander-scope", async () => {
  const { runWithCommanderDb } = await import("@/lib/db/tenant-context");
  return {
    withCommanderScope: (_org: string, work: () => Promise<unknown>) =>
      process.env.TENANT_RLS_ENABLED === "on" ? runWithCommanderDb(state.db, work) : work(),
  };
});
vi.mock("@/lib/agents/run-owned-task", () => ({
  runOwnedTask: state.runOwnedTask,
  taskStatusAfterRun: state.settled,
}));
vi.mock("next/server", () => ({
  after: () => {
    throw new Error("no request");
  },
}));
vi.mock("@/lib/agents/worker", () => ({
  WORKER_TOOLS: { workspace_readiness_inspect: {} },
}));
vi.mock("@/lib/agents/command-center", () => ({
  firstAgentIdentityWithTool: async () => ({ id: "agent" }),
}));

import { workspaceQueue } from "@/lib/agents/queue-candidates";
import { startInBackground, workspaceHasRoom } from "@/lib/agents/in-process-dispatch";
import { DispatchDeadline, withDeadline } from "@/lib/agents/scheduler";

const ORG = "11111111-1111-4111-8111-111111111111";
let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  state.db = drizzle(pg);
  for (const name of [
    "0027_agent_command_center.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0034_agent_execution.sql",
    "pending/0038_schedule_and_agent_model.sql",
  ]) {
    const migration = readFileSync(join(process.cwd(), "lib/db/migrations", name), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await pg.exec(statement);
    }
  }
});

beforeEach(async () => {
  await pg.exec('DELETE FROM "AgentExecution"; DELETE FROM "AgentApproval"; DELETE FROM "AgentDecision"; DELETE FROM "AgentTask"');
  state.runOwnedTask.mockReset().mockResolvedValue({ ok: true, status: "completed" });
  state.settled.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  delete process.env.TENANT_RLS_ENABLED;
  delete process.env.SCHEDULER_PER_ORG_LIMIT;
  state.sharedAllowed = false;
});

afterAll(async () => {
  await pg.close();
});

async function task(title: string): Promise<string> {
  const rows = await pg.query<{ id: string }>(
    `insert into "AgentTask" (title, instruction, status, "organizationId") values ($1, 'x', 'pending', $2) returning id`,
    [title, ORG]
  );
  return rows.rows[0].id;
}

async function approval(taskId: string, status: string, at: string) {
  await pg.query(
    `insert into "AgentApproval" ("taskId", reason, status, "organizationId", "createdAt") values ($1, 'r', $2, $3, $4)`,
    [taskId, status, ORG, at]
  );
}

describe("workspace queue and the tenant flag", () => {
  test("flag off: reads on the shared connection, filtered to the workspace", async () => {
    process.env.TENANT_RLS_ENABLED = "off";
    state.sharedAllowed = true;
    const id = await task("one");
    await pg.query(`insert into "AgentTask" (title, instruction, status, "organizationId") values ('other', 'x', 'pending', 'other-org')`);
    const { withCommanderScope } = await import("@/lib/agents/commander-scope");
    const queue = await withCommanderScope(ORG, () => workspaceQueue(ORG, 5));
    expect(queue.runnable.map((t) => t.id)).toEqual([id]);
  });

  test("flag on: runs on the tenant transaction and never touches the shared connection", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    const id = await task("one");
    const { withCommanderScope } = await import("@/lib/agents/commander-scope");
    const queue = await withCommanderScope(ORG, () => workspaceQueue(ORG, 5));
    expect(queue.runnable.map((t) => t.id)).toEqual([id]);
  });

  test("flag on without a tenant transaction: refused, not read on the shared connection", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    await expect(workspaceQueue(ORG, 5)).rejects.toThrow("workspace_queue_requires_commander_scope");
  });
});

describe("only the latest approval request decides", () => {
  test("an old pending request does not hide a newer approval or rejection", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    const approvedLater = await task("approved later");
    await approval(approvedLater, "pending", "2026-12-01T00:00:00Z");
    await approval(approvedLater, "approved", "2026-12-02T00:00:00Z");
    const rejectedLater = await task("rejected later");
    await approval(rejectedLater, "pending", "2026-12-01T00:00:00Z");
    await approval(rejectedLater, "rejected", "2026-12-02T00:00:00Z");
    const waiting = await task("re-requested");
    await approval(waiting, "approved", "2026-12-01T00:00:00Z");
    await approval(waiting, "pending", "2026-12-02T00:00:00Z");
    const plain = await task("no approval");

    const { withCommanderScope } = await import("@/lib/agents/commander-scope");
    const queue = await withCommanderScope(ORG, () => workspaceQueue(ORG, 10));
    // A rejected task is still handed to the worker, which revalidates and fails it once.
    expect(new Set(queue.runnable.map((t) => t.id))).toEqual(new Set([approvedLater, rejectedLater, plain]));
    expect(queue.waitingApproval).toBe(1);
  });
});

describe("the chat path obeys the workspace's running limit", () => {
  async function running(n: number) {
    for (let i = 0; i < n; i += 1) {
      const id = await task(`running ${i}`);
      await pg.query(
        `insert into "AgentExecution" ("taskId", "organizationId", tool, status) values ($1, $2, 'workspace_readiness_inspect', 'running')`,
        [id, ORG]
      );
    }
  }

  test("room is counted from running executions, the same rows the scheduler counts", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.SCHEDULER_PER_ORG_LIMIT = "2";
    const { withCommanderScope } = await import("@/lib/agents/commander-scope");
    await running(1);
    expect(await withCommanderScope(ORG, () => workspaceHasRoom(ORG))).toBe(true);
    await running(1);
    expect(await withCommanderScope(ORG, () => workspaceHasRoom(ORG))).toBe(false);
  });

  test("a workspace at its limit keeps the task pending instead of starting it", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.SCHEDULER_PER_ORG_LIMIT = "2";
    await running(2);
    const id = await task("chat task");
    startInBackground(ORG, id, null);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(state.runOwnedTask).not.toHaveBeenCalled();
  });

  test("a workspace below its limit starts the task", async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.SCHEDULER_PER_ORG_LIMIT = "2";
    await running(1);
    const id = await task("chat task");
    startInBackground(ORG, id, null);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(state.runOwnedTask).toHaveBeenCalledWith(ORG, id, null);
  });
});

describe("dispatch deadline", () => {
  test("a dispatch that never settles is cut off", async () => {
    await expect(withDeadline(new Promise(() => {}), 20)).rejects.toBeInstanceOf(DispatchDeadline);
  });
  test("a dispatch that settles in time keeps its own result", async () => {
    await expect(withDeadline(Promise.resolve("done"), 1000)).resolves.toBe("done");
  });
});
