import { sql as query } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { runWithCommanderDb } from "@/lib/db/tenant-context";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

const testUrl = process.env.ZOOKA_TEST_ATOMIC_PG;
let gateUrl: string | undefined;
const permitted = Boolean(
  testUrl &&
    process.env.ZOOKA_DISPOSABLE_PG === "1" &&
    (() => {
      try {
        const url = new URL(testUrl);
        return (
          ["127.0.0.1", "localhost", "::1"].includes(url.hostname) &&
          url.pathname === "/zooka_atomic_test"
        );
      } catch {
        return false;
      }
    })()
);

const state = vi.hoisted(() => ({
  db: null as ReturnType<typeof drizzle> | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return state.db;
  },
}));

import {
  finishExecution,
  settleWorkerFailure,
  settleWorkerSuccess,
} from "@/lib/agents/command-center";
import { heartbeat, reclaimExpiredLeases } from "@/lib/agents/worker-lease";

const taskId = "11111111-1111-4111-8111-111111111111";
const executionId = "22222222-2222-4222-8222-222222222222";
const agentId = "33333333-3333-4333-8333-333333333333";
const agent = { id: agentId, organizationId: "org-a" } as never;
const input = {
  taskId,
  executionId,
  durationMs: 5,
  tool: "github_repo_inspect",
  summary: "ok",
  evidence: { verified: true },
};
let sql: ReturnType<typeof postgres>;
let pg: {
  exec: (text: string) => Promise<unknown>;
  query: (text: string) => Promise<{ rows: unknown[] }>;
  close: () => Promise<void>;
};

beforeEach(async () => {
  const url = inQueueGate ? gateUrl : testUrl;
  if (!url) {
    throw new Error("No disposable settlement database");
  }
  sql = postgres(url, { max: 5 });
  pg = {
    exec: async (text) => {
      await sql.unsafe(text);
    },
    query: async (text) => ({ rows: await sql.unsafe(text) }),
    close: async () => {
      await sql.end();
    },
  };
  state.db = drizzle(sql);
  await pg.exec(
    'DROP TABLE IF EXISTS "AgentExecution"; DROP TABLE IF EXISTS "AgentTask"; DROP FUNCTION IF EXISTS fail_finish() CASCADE; DROP FUNCTION IF EXISTS fail_task_report() CASCADE;'
  );
  await pg.exec(`
    CREATE TABLE "AgentTask" (
      id uuid primary key, title text, instruction text, "organizationId" text, "ownerAgentId" uuid,
      priority text, dependencies json, environment text, status text, evidence text, "scheduleId" uuid,
      "scheduledFor" timestamptz, payload json, "approvalRequired" boolean, "projectId" uuid,
      "rollbackPlan" text, "claimedAt" timestamp, "reportedAt" timestamp, "createdBy" text, "createdAt" timestamp,
      "actorUserId" uuid, "agentUsageReservationId" uuid, "agentUsageReleaseRequested" boolean NOT NULL DEFAULT false
    );
    CREATE TABLE "AgentExecution" (
      id uuid primary key, "taskId" uuid, "organizationId" text, "agentId" uuid, tool text, attempt integer,
      status text, "startedAt" timestamp, "finishedAt" timestamp, "durationMs" integer, "resultSummary" text,
      "evidenceRef" text, error text, "leaseExpiresAt" timestamp, "heartbeatAt" timestamp,
      "idempotencyKey" text, "recoveredFrom" uuid
    );
    INSERT INTO "AgentTask" (id,"organizationId","ownerAgentId",status,"approvalRequired") VALUES ('${taskId}','org-a','${agentId}','in_progress',false);
    INSERT INTO "AgentExecution" (id,"taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt") VALUES ('${executionId}','${taskId}','org-a','${agentId}','github_repo_inspect',1,'running',now() + interval '1 minute');
  `);
});
afterEach(async () => {
  await pg.close();
  state.db = null;
});

async function statuses() {
  return (
    await pg.query(
      `SELECT t.status task, e.status execution FROM "AgentTask" t JOIN "AgentExecution" e ON e."taskId"=t.id`
    )
  ).rows[0];
}
describe.skipIf(!inQueueGate && !permitted)("atomic worker completion", () => {
  beforeAll(async () => {
    if (inQueueGate) {
      gateUrl = (await createGateQueueDatabase("zooka_atomic_test")).adminUrl;
    }
  });
  test("persists both rows together", async () => {
    expect(await settleWorkerSuccess(agent, input)).toBe(true);
    expect(await statuses()).toEqual({
      task: "completed",
      execution: "succeeded",
    });
  });
  test("rolls task back when execution write fails", async () => {
    await pg.exec(
      `CREATE FUNCTION fail_finish() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'succeeded' THEN RAISE EXCEPTION 'injected_failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_finish BEFORE UPDATE ON "AgentExecution" FOR EACH ROW EXECUTE FUNCTION fail_finish();`
    );
    await expect(settleWorkerSuccess(agent, input)).rejects.toThrow();
    expect(await statuses()).toEqual({
      task: "in_progress",
      execution: "running",
    });
  });
  test("refuses expired lease and different tenant", async () => {
    await pg.exec(
      `UPDATE "AgentExecution" SET "leaseExpiresAt" = now() - interval '1 second'`
    );
    expect(await settleWorkerSuccess(agent, input)).toBe(false);
    expect(
      await settleWorkerSuccess(
        { id: agentId, organizationId: "org-b" } as never,
        input
      )
    ).toBe(false);
    expect(await statuses()).toEqual({
      task: "in_progress",
      execution: "running",
    });
  });
  test("expired lease cannot be renewed", async () => {
    await pg.exec(
      `UPDATE "AgentExecution" SET "leaseExpiresAt" = now() - interval '1 second'`
    );
    expect(await heartbeat(executionId, "org-a")).toBeNull();
    const row = (
      await pg.query(
        `SELECT "leaseExpiresAt" < now() AS expired FROM "AgentExecution"`
      )
    ).rows[0];
    expect(row).toEqual({ expired: true });
  });
  test("replay cannot resettle a completed execution", async () => {
    expect(await settleWorkerSuccess(agent, input)).toBe(true);
    expect(await settleWorkerSuccess(agent, input)).toBe(false);
    expect(await statuses()).toEqual({
      task: "completed",
      execution: "succeeded",
    });
  });
  test("refuses another agent or tenant with a valid lease", async () => {
    expect(
      await settleWorkerSuccess(
        {
          id: "44444444-4444-4444-8444-444444444444",
          organizationId: "org-a",
        } as never,
        input
      )
    ).toBe(false);
    expect(
      await settleWorkerSuccess(
        { id: agentId, organizationId: "org-b" } as never,
        input
      )
    ).toBe(false);
    expect(await statuses()).toEqual({
      task: "in_progress",
      execution: "running",
    });
  });
  test("concurrent completion permits only one settlement", async () => {
    const results = await Promise.all([
      settleWorkerSuccess(agent, input),
      settleWorkerSuccess(agent, input),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await statuses()).toEqual({
      task: "completed",
      execution: "succeeded",
    });
  });
  test("lease fencing uses current database time inside a long transaction", async () => {
    if (!state.db) {
      throw new Error("Settlement database not initialized");
    }
    await state.db.transaction(async (tx) =>
      runWithCommanderDb(tx, async () => {
        await tx.execute(
          query`UPDATE "AgentExecution" SET "leaseExpiresAt" = clock_timestamp() + interval '100 milliseconds'`
        );
        await tx.execute(query`SELECT pg_sleep(0.2)`);
        expect(await heartbeat(executionId, "org-a")).toBeNull();
      })
    );
  });
  test("recovery uses database clock even if application clock is ahead", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-01-01T00:00:00Z"));
    try {
      const repaired = await reclaimExpiredLeases(
        async (_org, fn) => fn(),
        [
          {
            executionId,
            taskId,
            organizationId: "org-a",
            tool: "github_repo_inspect",
          },
        ],
        () => true
      );
      expect(repaired).toEqual([]);
      expect(await statuses()).toEqual({
        task: "in_progress",
        execution: "running",
      });
    } finally {
      vi.useRealTimers();
    }
  });
  test("cancelled task remains cancelled if lease expires before execution close", async () => {
    await pg.exec(
      `UPDATE "AgentTask" SET status = 'cancelled'; UPDATE "AgentExecution" SET "leaseExpiresAt" = clock_timestamp() - interval '1 second'`
    );
    expect(await settleWorkerSuccess(agent, input)).toBe(false);
    expect(await heartbeat(executionId, "org-a")).toBeNull();
    await reclaimExpiredLeases(
      async (_org, fn) => fn(),
      [
        {
          executionId,
          taskId,
          organizationId: "org-a",
          tool: "github_repo_inspect",
        },
      ],
      () => true
    );
    expect(await statuses()).toEqual({
      task: "cancelled",
      execution: "timed_out",
    });
  });
  test("heartbeat waiting on row lock cannot renew a lease that expires while waiting", async () => {
    await pg.exec(
      `UPDATE "AgentExecution" SET "leaseExpiresAt" = clock_timestamp() + interval '200 milliseconds'`
    );
    let renewal: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM "AgentExecution" WHERE id = ${executionId} FOR UPDATE`;
      renewal = heartbeat(executionId, "org-a");
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(await renewal).toBeNull();
  });
  test("finish waiting on row lock cannot close an expired lease", async () => {
    await pg.exec(
      `UPDATE "AgentExecution" SET "leaseExpiresAt" = clock_timestamp() + interval '200 milliseconds'`
    );
    let closing: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM "AgentExecution" WHERE id = ${executionId} FOR UPDATE`;
      closing = finishExecution({
        organizationId: "org-a",
        executionId,
        status: "failed",
        durationMs: 10,
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(await closing).toBeNull();
  });
  test("failure settlement rolls execution back when task report fails", async () => {
    await pg.exec(
      `CREATE FUNCTION fail_task_report() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'failed' THEN RAISE EXCEPTION 'injected_task_report_failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_task_report BEFORE UPDATE ON "AgentTask" FOR EACH ROW EXECUTE FUNCTION fail_task_report();`
    );
    await expect(
      settleWorkerFailure(agent, {
        taskId,
        executionId,
        status: "failed",
        durationMs: 7,
        error: "tool_failure",
        evidence: "failure",
      })
    ).rejects.toThrow();
    expect(await statuses()).toEqual({
      task: "in_progress",
      execution: "running",
    });
  });
  test("failure settlement persists task and timeout together", async () => {
    expect(
      await settleWorkerFailure(agent, {
        taskId,
        executionId,
        status: "timed_out",
        durationMs: 7,
        error: "timeout",
        evidence: "timeout",
      })
    ).toBe(true);
    expect(await statuses()).toEqual({
      task: "failed",
      execution: "timed_out",
    });
  });
  test("cannot report cancelled task", async () => {
    await pg.exec(`UPDATE "AgentTask" SET status = 'cancelled'`);
    expect(await settleWorkerSuccess(agent, input)).toBe(false);
    expect(await statuses()).toEqual({
      task: "cancelled",
      execution: "running",
    });
  });
});
