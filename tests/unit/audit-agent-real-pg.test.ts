import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, test, vi } from "vitest";

/**
 * The full platform audit agent on a real server, inside the tenant transaction.
 *
 * Owner decision (2026-12-10): a separate agent for "افحص المنصة بالكامل", assigned exactly the
 * platform-audit tools, read and report only. The single-tool inspector is not widened, no
 * other agent changes, and the audit agent is never picked for unassigned work.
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
  AUDIT_AGENT_TOOLS,
  auditAgentSlug,
  countOtherActiveAgents,
  ensureAuditAgent,
  ensureInspectorAgent,
  firstAgentIdentity,
  firstAgentIdentityWithTool,
  INSPECTOR_TOOL,
  inspectorSlug,
  isInspectorAgent,
} from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);

const ORG_A = "61111111-1111-4111-8111-111111111111";
const ORG_B = "62222222-2222-4222-8222-222222222222";
const EXISTING = "6aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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

const rowBySlug = async (org: string, slug: string) =>
  admin`select id, status, "allowedTools" from "AgentIdentity" where "organizationId" = ${org} and slug = ${slug}`;

describe.skipIf(!ready)("full platform audit agent on real PostgreSQL", () => {
  beforeAll(async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    admin = postgres(ADMIN as string, { max: 1 });
    await admin.unsafe("select pg_advisory_lock(727272)");
    await applyMigrations();
    await admin`delete from "AgentTask" where "organizationId" in (${ORG_A}, ${ORG_B})`;
    await admin`delete from "AgentIdentity" where "organizationId" in (${ORG_A}, ${ORG_B})`;
    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId", "allowedTools")
                values (${EXISTING}, 'audit-test-existing', 'Existing', 'worker', 'hx', ${ORG_A}, '["daily_evolution_cycle"]'::json)`;
  }, 60_000);

  afterAll(async () => {
    await admin
      .unsafe("select pg_advisory_unlock(727272)")
      .catch(() => undefined);
    await admin?.end();
  });

  test("is created once, active, with exactly the platform-audit tools", async () => {
    const first = await withCommanderScope(ORG_A, () =>
      ensureAuditAgent(ORG_A)
    );
    const second = await withCommanderScope(ORG_A, () =>
      ensureAuditAgent(ORG_A)
    );
    assert.equal(first.ok && first.created, true);
    assert.equal(second.ok && !second.created, true);
    assert.equal(
      first.ok && second.ok && first.agentId === second.agentId,
      true
    );
    const rows = await rowBySlug(ORG_A, auditAgentSlug(ORG_A));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "active");
    assert.deepEqual(rows[0].allowedTools, [...AUDIT_AGENT_TOOLS]);
  });

  test("does not widen the inspector, and the two are distinct agents", async () => {
    const inspector = await withCommanderScope(ORG_A, () =>
      ensureInspectorAgent(ORG_A)
    );
    const audit = await withCommanderScope(ORG_A, () =>
      ensureAuditAgent(ORG_A)
    );
    assert.equal(
      inspector.ok && audit.ok && inspector.agentId !== audit.agentId,
      true
    );
    const [row] = await rowBySlug(ORG_A, inspectorSlug(ORG_A));
    assert.deepEqual(row.allowedTools, Array.of(INSPECTOR_TOOL));
    assert.notEqual(auditAgentSlug(ORG_A), inspectorSlug(ORG_A));
  });

  test("leaves every other agent untouched", async () => {
    const [existing] =
      await admin`select status, "allowedTools" from "AgentIdentity" where id = ${EXISTING}`;
    assert.equal(existing.status, "active");
    assert.deepEqual(existing.allowedTools, ["daily_evolution_cycle"]);
  });

  test("is never chosen for unassigned work and never counted as a way to run it", async () => {
    const oldest = await withCommanderScope(ORG_A, () =>
      firstAgentIdentity(ORG_A)
    );
    assert.equal(oldest?.id, EXISTING);
    for (const tool of AUDIT_AGENT_TOOLS) {
      const forTool = await withCommanderScope(ORG_A, () =>
        firstAgentIdentityWithTool(ORG_A, tool)
      );
      assert.equal(forTool, null, tool);
    }
    const others = await withCommanderScope(ORG_A, () =>
      countOtherActiveAgents({ organizationId: ORG_A, agentId: EXISTING })
    );
    assert.equal(others, 0);
    const audit = await withCommanderScope(ORG_A, () =>
      ensureAuditAgent(ORG_A)
    );
    assert.equal(audit.ok, true);
    if (audit.ok) {
      const recognised = await withCommanderScope(ORG_A, () =>
        isInspectorAgent({ organizationId: ORG_A, agentId: audit.agentId })
      );
      assert.equal(recognised, true);
    }
  });

  test("a disabled audit agent stays disabled", async () => {
    await admin`update "AgentIdentity" set status = 'disabled' where slug = ${auditAgentSlug(ORG_A)}`;
    const result = await withCommanderScope(ORG_A, () =>
      ensureAuditAgent(ORG_A)
    );
    assert.deepEqual(result, { ok: false, reason: "audit_agent_disabled" });
    const rows = await rowBySlug(ORG_A, auditAgentSlug(ORG_A));
    assert.equal(rows[0].status, "disabled");
  });

  test("one removed tool is not restored", async () => {
    await admin`update "AgentIdentity" set status = 'active', "allowedTools" = '["skill_run","workspace_readiness_inspect"]'::json where slug = ${auditAgentSlug(ORG_A)}`;
    const result = await withCommanderScope(ORG_A, () =>
      ensureAuditAgent(ORG_A)
    );
    assert.deepEqual(result, { ok: false, reason: "audit_agent_tool_removed" });
    const rows = await rowBySlug(ORG_A, auditAgentSlug(ORG_A));
    assert.deepEqual(rows[0].allowedTools, [
      "skill_run",
      "workspace_readiness_inspect",
    ]);
  });

  test("each workspace gets its own, invisible to the other", async () => {
    const b = await withCommanderScope(ORG_B, () => ensureAuditAgent(ORG_B));
    assert.equal(b.ok, true);
    assert.equal((await rowBySlug(ORG_B, auditAgentSlug(ORG_B))).length, 1);
    const crossRead = await withCommanderScope(ORG_B, () =>
      isInspectorAgent({ organizationId: ORG_B, agentId: EXISTING })
    );
    assert.equal(crossRead, false);
  });
});
