import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, test, vi } from "vitest";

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
vi.mock("@/lib/db/queries", () => ({
  get db() {
    if (!shared.db)
      throw new Error(
        "shared connection used: the request escaped its tenant scope"
      );
    return shared.db;
  },
}));

import { admittedStep, admitWorkspaceRun } from "@/lib/agents/admission";
import { createTask, startExecution } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let admin: ReturnType<typeof postgres>;
let sharedClient: ReturnType<typeof postgres> | null = null;

async function pending(
  count: number,
  payload: Record<string, unknown> | null = null
) {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = await withCommanderScope(ORG, () =>
      createTask({
        organizationId: ORG,
        title: `admission ${i}`,
        instruction: "inspect",
        createdBy: "owner",
        payload,
      })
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

/** Three distinct tasks try to start at once; the first admitted holds its claim open for a moment. */
async function raceThree(limit: number) {
  const ids = await pending(3);
  const step = admittedStep(ORG);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let admittedSoFar = 0;
  const attempts = ids.map((taskId) =>
    step(async () => {
      if (!(await admitWorkspaceRun(ORG, limit))) return false;
      const started = await startExecution({
        organizationId: ORG,
        taskId,
        agentId: AGENT,
        tool: "workspace_readiness_inspect",
        attempt: 1,
        leaseExpiresAt: new Date(Date.now() + 300_000),
      });
      assert.equal(started.ok, true);
      admittedSoFar += 1;
      await gate;
      return true;
    })
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  const whileHeld = admittedSoFar;
  release();
  const results = await Promise.all(attempts);
  return { whileHeld, admitted: results.filter(Boolean).length };
}

describe.skipIf(!ready)("workspace admission", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    admin = postgres(ADMIN as string, { max: 2 });
    await admin.unsafe("select pg_advisory_lock(727272)");
    for (const name of [
      "0027_agent_command_center.sql",
      "pending/0028_agent_tenant_scope.sql",
      "pending/0030_agent_rls_policies.sql",
      "pending/0031_tenant_runtime_role.sql",
      "pending/0033_decision_audit_uniqueness.sql",
      "pending/0038_schedule_and_agent_model.sql",
      "pending/0039_launch_plan.sql",
      "pending/0040_agent_tools_and_instructions.sql",
      "pending/0041_workspace_projects.sql",
      "pending/0034_agent_execution.sql",
      "pending/0035_worker_lease_and_scheduler.sql",
    ]) {
      const body = readFileSync(
        join(process.cwd(), "lib/db/migrations", name),
        "utf8"
      );
      for (const part of body.split("--> statement-breakpoint")) {
        const statement = part.trim();
        if (!statement) continue;
        try {
          await admin.unsafe(statement);
        } catch (error) {
          if (
            !/already exists|does not exist|skipping/i.test(
              (error as Error).message
            )
          )
            throw error;
        }
      }
    }
    await admin`delete from "AgentExecution" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentTask" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentIdentity" where id = ${AGENT}`;
    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values (${AGENT}, 'admission-agent', 'Admission', 'worker', 'hc', ${ORG}, ${JSON.stringify(["workspace_readiness_inspect"])}::text::json)`;
  }, 120_000);

  beforeEach(async () => {
    await admin`delete from "AgentExecution" where "organizationId" = ${ORG}`;
    await admin`delete from "AgentTask" where "organizationId" = ${ORG}`;
  });

  afterAll(async () => {
    if (!admin) return;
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
    const { whileHeld, admitted } = await raceThree(2);
    assert.equal(
      whileHeld,
      1,
      "the others wait for the first claim to commit, they do not count around it"
    );
    assert.equal(admitted, 1);
    assert.equal(await runningCount(), 2);
  });

  test("tenant scope off: the step is still one transaction, so the same race admits exactly one", async () => {
    process.env.TENANT_RLS_ENABLED = "off";
    sharedClient ??= postgres(ADMIN as string, { max: 4 });
    shared.db = drizzle(sharedClient);
    try {
      await seedRunning(1);
      const { whileHeld, admitted } = await raceThree(2);
      assert.equal(whileHeld, 1);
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
    const outcome = await runOwnedTask(ORG, taskId);
    assert.equal(
      (outcome as { error?: string }).error,
      "workspace_at_capacity"
    );
    const [row] =
      await admin`select status from "AgentTask" where id = ${taskId}`;
    assert.equal(row.status, "pending");
    assert.equal(await runningCount(), 2);
  });
});
