import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";

const created: unknown[] = [];
const skills: { name: string; description: string; enabled: boolean }[] = [];
vi.mock("server-only", () => ({}));
vi.mock("@/lib/projects/store", () => ({
  listProjects: vi.fn(async () => [
    {
      id: "p1",
      name: "Alpha",
      status: "active",
      createdAt: new Date(0),
      brief: { secret: 1 },
    },
  ]),
  createProject: vi.fn(
    async (input: { name: string; organizationId: string }) => {
      created.push(input);
      return {
        ok: true,
        project: {
          id: "p2",
          name: input.name,
          status: "active",
          createdAt: new Date(0),
        },
      };
    }
  ),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (_context: unknown, work: () => unknown) => work(),
}));
vi.mock("@/lib/agents/command-center", () => ({
  listAgents: vi.fn(async () => []),
  listApprovals: vi.fn(async () => []),
}));
const createAgentFromTemplate = vi.fn(
  async (input: { organizationId: string; templateId: string }) => ({
    ok: true as const,
    agent: { id: "a1", slug: `${input.templateId}-abc123`, displayName: "x" },
    runTool: "connector_catalog",
  })
);
vi.mock("@/lib/agents/create-from-template", () => ({
  createAgentFromTemplate,
}));
vi.mock("@/lib/agents/schedule", () => ({
  listSchedules: vi.fn(async () => []),
}));
vi.mock("@/lib/db/queries", () => ({
  getAdminOverview: vi.fn(async () => ({})),
  getWorkspaceBilling: vi.fn(async () => ({})),
}));
vi.mock("@/lib/db/skills", () => ({
  listWorkspaceSkills: vi.fn(async () => skills),
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: vi.fn(async () => ({})),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: () => false,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: vi.fn(async () => ({})),
}));

const { createPlatformTools } = await import("@/lib/ai/tools/platform");

interface Exec {
  execute: (
    input: unknown,
    options: unknown
  ) => Promise<Record<string, unknown>>;
  needsApproval?: unknown;
}
const base = {
  userId: "u1",
  organizationId: "org1",
  platformRole: null,
  agentEntitled: true,
} as const;

beforeEach(() => {
  created.length = 0;
  skills.length = 0;
});

test("projects list returns only display fields of the caller's workspace", async () => {
  const tools = createPlatformTools({
    ...base,
    workspaceRole: "member",
  }) as unknown as Record<string, Exec>;
  const result = await tools.listWorkspaceProjects.execute(
    {},
    { toolCallId: "t" }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.projects, [
    {
      id: "p1",
      name: "Alpha",
      status: "active",
      createdAt: new Date(0).toISOString(),
    },
  ]);
});

test("project creation always needs approval and a workspace owner/admin", async () => {
  const member = createPlatformTools({
    ...base,
    workspaceRole: "member",
  }) as unknown as Record<string, Exec>;
  assert.equal(member.createWorkspaceProject.needsApproval, true);
  const denied = await member.createWorkspaceProject.execute(
    { name: "Test" },
    { toolCallId: "t" }
  );
  assert.equal(denied.code, "permission_denied");
  assert.equal(created.length, 0);

  const owner = createPlatformTools({
    ...base,
    workspaceRole: "owner",
  }) as unknown as Record<string, Exec>;
  const ok = await owner.createWorkspaceProject.execute(
    { name: "Test" },
    { toolCallId: "t" }
  );
  assert.equal(ok.ok, true);
  assert.equal((ok.project as { id: string }).id, "p2");
  assert.equal(
    (created[0] as { organizationId: string }).organizationId,
    "org1"
  );
});

test("a free-plan owner (no agent mode) can create a project after approval, like the Projects page", async () => {
  const freeOwner = createPlatformTools({
    ...base,
    agentEntitled: false,
    workspaceRole: "owner",
  }) as unknown as Record<string, Exec>;
  assert.equal(freeOwner.createWorkspaceProject.needsApproval, true);
  const ok = await freeOwner.createWorkspaceProject.execute(
    { name: "Free" },
    { toolCallId: "t" }
  );
  assert.equal(ok.ok, true);
  const freeMember = createPlatformTools({
    ...base,
    agentEntitled: false,
    workspaceRole: "member",
  }) as unknown as Record<string, Exec>;
  const denied = await freeMember.createWorkspaceProject.execute(
    { name: "Free" },
    { toolCallId: "t" }
  );
  assert.equal(denied.code, "permission_denied");
});

test("admin overview is not registered for a workspace owner without a platform role", () => {
  const owner = createPlatformTools({
    ...base,
    workspaceRole: "owner",
  }) as unknown as Record<string, Exec>;
  assert.equal(owner.readAdminOverview, undefined);
});

test("draft skill packs do not displace enabled workspace skills in tool discovery", async () => {
  skills.push(
    ...Array.from({ length: 78 }, (_, index) => ({
      name: `draft-${index}`,
      description: "draft guidance",
      enabled: false,
    })),
    { name: "existing", description: "Active skill", enabled: true }
  );
  const tools = createPlatformTools({
    ...base,
    workspaceRole: "member",
  }) as unknown as Record<string, Exec>;
  const result = await tools.listWorkspaceSkills.execute(
    {},
    { toolCallId: "t" }
  );
  assert.deepEqual(result, {
    ok: true,
    count: 1,
    skills: [{ name: "existing", description: "Active skill", enabled: true }],
  });
});

test("adding a ready-made agent from chat needs approval and a workspace owner/admin", async () => {
  createAgentFromTemplate.mockClear();
  const member = createPlatformTools({
    ...base,
    workspaceRole: "member",
  }) as unknown as Record<string, Exec>;
  assert.equal(member.createWorkspaceAgent.needsApproval, true);
  const denied = await member.createWorkspaceAgent.execute(
    { templateId: "writer" },
    { toolCallId: "t" }
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "permission_denied");
  assert.equal(createAgentFromTemplate.mock.calls.length, 0);

  const owner = createPlatformTools({
    ...base,
    workspaceRole: "owner",
  }) as unknown as Record<string, Exec>;
  const ok = await owner.createWorkspaceAgent.execute(
    { templateId: "writer" },
    { toolCallId: "t" }
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.openAt, "/workspace/agents");
  assert.equal(createAgentFromTemplate.mock.calls[0][0].organizationId, "org1");
});
