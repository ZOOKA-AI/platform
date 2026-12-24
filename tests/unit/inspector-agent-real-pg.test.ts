import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, test, vi } from "vitest";

/**
 * The internal inspector on a real server, inside the tenant transaction.
 *
 * Owner rules (2026-12-10): one inspector per workspace, created once, assigned only the
 * readiness tool, never reactivated or re-tooled automatically, never widening any other
 * agent, and never picked for unassigned work.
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

import {
  countOtherActiveAgents,
  createTask,
  ensureInspectorAgent,
  firstAgentIdentity,
  firstAgentIdentityWithTool,
  INSPECTOR_TOOL,
  inspectorSlug,
  isInspectorAgent,
  restartTask,
  retryTask,
  settleRefusedTask,
} from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);

const ORG_A = "51111111-1111-4111-8111-111111111111";
const ORG_B = "52222222-2222-4222-8222-222222222222";
const EXISTING = "5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let admin: ReturnType<typeof postgres>;

async function applyMigrations() {
  const files = [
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
    "pending/0070_agent_permissions.sql",
    "pending/0058_runtime_grants_repair.sql",
  ];
  for (const name of files) {
    const body = readFileSync(
      join(process.cwd(), "lib/db/migrations", name),
      "utf8"
    );
    for (const part of body.split("--> statement-breakpoint")) {
      const statement = part.trim();
      if (!statement) {
        continue;
      }
      if (
        /REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public/i.test(
          statement
        )
      ) {
        continue;
      }
      try {
        await admin.unsafe(statement);
      } catch (error) {
        if (!/already exists|does not exist/i.test((error as Error).message)) {
          throw error;
        }
      }
    }
  }
}

const inspectorRows = async (org: string) =>
  admin`select id, status, "allowedTools" from "AgentIdentity" where "organizationId" = ${org} and slug = ${inspectorSlug(org)}`;

describe.skipIf(!ready)("internal inspector agent on real PostgreSQL", () => {
  beforeAll(async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    admin = postgres(ADMIN as string, { max: 1 });
    await admin.unsafe("select pg_advisory_lock(727272)");
    await applyMigrations();
    await admin`delete from "AgentTask" where "organizationId" in (${ORG_A}, ${ORG_B})`;
    await admin`delete from "AgentIdentity" where "organizationId" in (${ORG_A}, ${ORG_B})`;
    // An existing, older agent with a different tool: it must stay exactly as it is.
    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values (${EXISTING}, 'insp-test-existing', 'Existing', 'worker', 'hx', ${ORG_A}, '["daily_evolution_cycle"]'::json)`;
  }, 60_000);

  afterAll(async () => {
    await admin
      .unsafe("select pg_advisory_unlock(727272)")
      .catch(() => undefined);
    await admin?.end();
  });

  test("is created once, active, with only the readiness tool", async () => {
    const first = await withCommanderScope(ORG_A, () =>
      ensureInspectorAgent(ORG_A)
    );
    const second = await withCommanderScope(ORG_A, () =>
      ensureInspectorAgent(ORG_A)
    );
    assert.equal(first.ok && first.created, true);
    assert.equal(second.ok && !second.created, true);
    assert.equal(
      first.ok && second.ok && first.agentId === second.agentId,
      true
    );
    const rows = await inspectorRows(ORG_A);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "active");
    assert.deepEqual(rows[0].allowedTools, Array.of(INSPECTOR_TOOL));
  });

  test("leaves every other agent untouched", async () => {
    const [existing] =
      await admin`select status, "allowedTools" from "AgentIdentity" where id = ${EXISTING}`;
    assert.equal(existing.status, "active");
    assert.deepEqual(existing.allowedTools, ["daily_evolution_cycle"]);
  });

  test("is never chosen for unassigned work", async () => {
    const oldest = await withCommanderScope(ORG_A, () =>
      firstAgentIdentity(ORG_A)
    );
    assert.equal(oldest?.id, EXISTING);
    const forTool = await withCommanderScope(ORG_A, () =>
      firstAgentIdentityWithTool(ORG_A, INSPECTOR_TOOL)
    );
    assert.equal(forTool, null);
  });

  test("a disabled inspector stays disabled", async () => {
    await admin`update "AgentIdentity" set status = 'disabled' where slug = ${inspectorSlug(ORG_A)}`;
    const result = await withCommanderScope(ORG_A, () =>
      ensureInspectorAgent(ORG_A)
    );
    assert.deepEqual(result, { ok: false, reason: "inspector_disabled" });
    const rows = await inspectorRows(ORG_A);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "disabled");
  });

  test("a removed tool is not restored", async () => {
    await admin`update "AgentIdentity" set status = 'active', "allowedTools" = '[]'::json where slug = ${inspectorSlug(ORG_A)}`;
    const result = await withCommanderScope(ORG_A, () =>
      ensureInspectorAgent(ORG_A)
    );
    assert.deepEqual(result, { ok: false, reason: "inspector_tool_removed" });
    const rows = await inspectorRows(ORG_A);
    assert.deepEqual(rows[0].allowedTools, []);
  });

  test("each workspace gets its own, invisible to the other", async () => {
    const b = await withCommanderScope(ORG_B, () =>
      ensureInspectorAgent(ORG_B)
    );
    assert.equal(b.ok, true);
    assert.equal((await inspectorRows(ORG_B)).length, 1);
    assert.notEqual(inspectorSlug(ORG_A), inspectorSlug(ORG_B));
  });

  test("a refused, never-started task is closed so the task list agrees", async () => {
    const task = await withCommanderScope(ORG_A, () =>
      createTask({
        organizationId: ORG_A,
        title: "check",
        instruction: "x",
        createdBy: "owner",
      })
    );
    const status = await withCommanderScope(ORG_A, () =>
      settleRefusedTask({
        organizationId: ORG_A,
        taskId: task.id,
        reason: "no_agent_with_tool",
      })
    );
    assert.equal(status, "failed");
    const [row] =
      await admin`select status, evidence from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "failed");
    assert.match(String(row.evidence), /no_agent_with_tool/);
  });

  test("finds the only eligible agent even after 50 ineligible ones", async () => {
    const ORG_C = "53333333-3333-4333-8333-333333333333";
    await admin`delete from "AgentIdentity" where "organizationId" = ${ORG_C}`;
    for (let i = 0; i < 50; i++) {
      await admin`insert into "AgentIdentity" (slug, "displayName", role, "keyHash", "organizationId", "allowedTools", "createdAt")
                  values (${`insp-many-${i}`}, 'N', 'worker', 'hn', ${ORG_C}, '["daily_evolution_cycle"]'::json, now() - interval '1 hour' + ${i} * interval '1 second')`;
    }
    const [eligible] =
      await admin`insert into "AgentIdentity" (slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values ('insp-many-51', 'E', 'worker', 'he', ${ORG_C}, '["workspace_readiness_inspect"]'::json) returning id`;
    const found = await withCommanderScope(ORG_C, () =>
      firstAgentIdentityWithTool(ORG_C, INSPECTOR_TOOL)
    );
    assert.equal(found?.id, eligible.id);
    await admin`delete from "AgentIdentity" where "organizationId" = ${ORG_C}`;
  });

  test("a retried platform check stays with the inspector; other retries are unassigned", async () => {
    const ORG_D = "54444444-4444-4444-8444-444444444444";
    await admin`delete from "AgentTask" where "organizationId" = ${ORG_D}`;
    await admin`delete from "AgentIdentity" where "organizationId" = ${ORG_D}`;
    const inspector = await withCommanderScope(ORG_D, () =>
      ensureInspectorAgent(ORG_D)
    );
    assert.equal(inspector.ok, true);
    const inspectorId = inspector.ok ? inspector.agentId : "";
    const [worker] =
      await admin`insert into "AgentIdentity" (slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values ('insp-retry-worker', 'W', 'worker', 'hw', ${ORG_D}, '["daily_evolution_cycle"]'::json) returning id`;

    const check = await withCommanderScope(ORG_D, () =>
      createTask({
        organizationId: ORG_D,
        title: "check",
        instruction: "x",
        createdBy: "owner",
        ownerAgentId: inspectorId,
      })
    );
    const other = await withCommanderScope(ORG_D, () =>
      createTask({
        organizationId: ORG_D,
        title: "other",
        instruction: "x",
        createdBy: "owner",
        ownerAgentId: worker.id,
      })
    );
    await admin`update "AgentTask" set status = 'failed' where id in (${check.id}, ${other.id})`;

    const a = await withCommanderScope(ORG_D, () =>
      retryTask({
        organizationId: ORG_D,
        taskId: check.id,
        by: "owner",
        reason: "again",
      })
    );
    const b = await withCommanderScope(ORG_D, () =>
      retryTask({
        organizationId: ORG_D,
        taskId: other.id,
        by: "owner",
        reason: "again",
      })
    );
    assert.equal(a.ok && b.ok, true);
    const [ra] =
      await admin`select "ownerAgentId", status from "AgentTask" where id = ${check.id}`;
    const [rb] =
      await admin`select "ownerAgentId", status from "AgentTask" where id = ${other.id}`;
    assert.equal(ra.ownerAgentId, inspectorId);
    assert.equal(ra.status, "pending");
    assert.equal(rb.ownerAgentId, null);
  });

  test("the inspector is not counted as a way to run work, and is recognised", async () => {
    const ORG_E = "55555555-5555-4555-8555-555555555555";
    await admin`delete from "AgentIdentity" where "organizationId" = ${ORG_E}`;
    const inspector = await withCommanderScope(ORG_E, () =>
      ensureInspectorAgent(ORG_E)
    );
    const inspectorId = inspector.ok ? inspector.agentId : "";
    const [worker] =
      await admin`insert into "AgentIdentity" (slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values ('insp-count-worker', 'W', 'worker', 'hw', ${ORG_E}, '[]'::json) returning id`;
    // Disabling the only ordinary agent is still guarded: the inspector does not count.
    assert.equal(
      await withCommanderScope(ORG_E, () =>
        countOtherActiveAgents({ organizationId: ORG_E, agentId: worker.id })
      ),
      0
    );
    assert.equal(
      await withCommanderScope(ORG_E, () =>
        isInspectorAgent({ organizationId: ORG_E, agentId: inspectorId })
      ),
      true
    );
    assert.equal(
      await withCommanderScope(ORG_E, () =>
        isInspectorAgent({ organizationId: ORG_E, agentId: worker.id })
      ),
      false
    );
    // Another workspace cannot even learn that it is an inspector.
    assert.equal(
      await withCommanderScope(ORG_A, () =>
        isInspectorAgent({ organizationId: ORG_A, agentId: inspectorId })
      ),
      false
    );
  });

  test("a new run copies the work, keeps the old task and its history, and stays with the inspector", async () => {
    const ORG_F = "56666666-6666-4666-8666-666666666666";
    await admin`delete from "AgentDecision" where "organizationId" = ${ORG_F}`;
    await admin`delete from "AgentTask" where "organizationId" = ${ORG_F}`;
    await admin`delete from "AgentIdentity" where "organizationId" = ${ORG_F}`;
    const inspector = await withCommanderScope(ORG_F, () =>
      ensureInspectorAgent(ORG_F)
    );
    const inspectorId = inspector.ok ? inspector.agentId : "";
    const old = await withCommanderScope(ORG_F, () =>
      createTask({
        organizationId: ORG_F,
        title: "Platform readiness inspection",
        instruction: "inspect",
        createdBy: "owner",
        ownerAgentId: inspectorId,
        payload: { tool: INSPECTOR_TOOL, label: "Owner platform check" },
      })
    );
    await admin`update "AgentTask" set status = 'failed', evidence = 'first run failed' where id = ${old.id}`;

    const pendingRefused = await withCommanderScope(ORG_F, () =>
      createTask({
        organizationId: ORG_F,
        title: "open",
        instruction: "x",
        createdBy: "owner",
      })
    );
    const refused = await withCommanderScope(ORG_F, () =>
      restartTask({
        organizationId: ORG_F,
        taskId: pendingRefused.id,
        by: "owner",
        reason: "again",
      })
    );
    assert.deepEqual(refused, { ok: false, error: "not_restartable" });

    const result = await withCommanderScope(ORG_F, () =>
      restartTask({
        organizationId: ORG_F,
        taskId: old.id,
        by: "owner",
        reason: "again",
      })
    );
    assert.equal(result.ok, true);
    const fresh = result.ok ? result.task : null;
    assert.notEqual(fresh?.id, old.id);
    assert.equal(fresh?.status, "pending");
    assert.equal(fresh?.ownerAgentId, inspectorId);
    assert.deepEqual(fresh?.payload, {
      tool: INSPECTOR_TOOL,
      label: "Owner platform check",
    });

    const repeated = await withCommanderScope(ORG_F, () =>
      restartTask({
        organizationId: ORG_F,
        taskId: old.id,
        by: "owner",
        reason: "response lost",
      })
    );
    assert.equal(repeated.ok && repeated.reused, true);
    assert.equal(repeated.ok && repeated.task.id, fresh?.id);

    const [kept] =
      await admin`select status, evidence from "AgentTask" where id = ${old.id}`;
    assert.equal(kept.status, "failed");
    assert.equal(kept.evidence, "first run failed");
    const decisions =
      await admin`select body from "AgentDecision" where "taskId" = ${old.id}`;
    assert.equal(decisions.length, 1);
    assert.match(String(decisions[0].body), new RegExp(String(fresh?.id)));
  });

  test("another workspace cannot start a new run of this task", async () => {
    const ORG_F = "56666666-6666-4666-8666-666666666666";
    const [row] =
      await admin`select id from "AgentTask" where "organizationId" = ${ORG_F} and status = 'failed' limit 1`;
    const result = await withCommanderScope(ORG_B, () =>
      restartTask({
        organizationId: ORG_B,
        taskId: row.id,
        by: "intruder",
        reason: "x",
      })
    );
    assert.deepEqual(result, { ok: false, error: "task_not_found" });
  });
});
