import { beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  scheduler: vi.fn(),
  requireRole: vi.fn(),
  audit: vi.fn(),
  createTask: vi.fn(),
  inspector: vi.fn(),
  auditor: vi.fn(),
  taskStatus: vi.fn(),
  stopped: vi.fn(),
  record: vi.fn(),
  project: vi.fn(),
  scope: vi.fn(),
  workspace: vi.fn(),
  entitlements: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: m.scope }));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: m.requireRole,
}));
vi.mock("@/lib/blog/store", () => ({ publishPost: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({
  appendAgentMessage: m.audit,
  getAgentHistory: vi.fn(),
  getWorkspaceBilling: vi.fn(),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: vi.fn(),
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: vi.fn(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: m.entitlements,
}));
vi.mock("@/lib/media/gateway-image", () => ({ generateStoredImage: vi.fn() }));
vi.mock("@/lib/agents/command-center", () => ({
  createTask: m.createTask,
  ensureInspectorAgent: m.inspector,
  ensureAuditAgent: m.auditor,
}));
vi.mock("@/lib/agents/emergency", () => ({
  EMERGENCY_STOP: "EMERGENCY_STOP",
  EMERGENCY_RESUME: "EMERGENCY_RESUME",
  isEmergencyStopped: m.stopped,
  recordEmergency: m.record,
}));
vi.mock("@/lib/agents/run-owned-task", () => ({
  runOwnedTask: m.scheduler,
  taskStatusAfterRun: m.taskStatus,
}));
vi.mock("@/lib/evolution/project", () => ({
  ensureEvolutionProject: m.project,
}));

import { POST } from "@/app/api/agent/commands/route";
import { parseCommand, runCommand } from "@/lib/agent/commands";

const owner = {
  organizationId: "ws-a",
  userId: "owner-a",
  role: "owner" as const,
};

beforeEach(() => {
  vi.resetAllMocks();
  m.scope.mockImplementation(async (_context, work) => work());
  m.stopped.mockResolvedValue(false);
  m.project.mockResolvedValue("project-evo");
  m.createTask.mockResolvedValue({ id: "task-1" });
  m.inspector.mockResolvedValue({
    ok: true,
    agentId: "inspector-1",
    created: false,
  });
  m.auditor.mockResolvedValue({ ok: true, agentId: "auditor-1", created: false });
  m.taskStatus.mockResolvedValue("completed");
  m.scheduler.mockResolvedValue({ ran: true, succeeded: 1 });
});

test("owner phrases map to the native commands, and cancelling the stop is not read as a stop", () => {
  expect(parseCommand("???? ????")).toMatchObject({
    kind: "command",
    spec: { id: "agents.evolve" },
  });
  expect(parseCommand("???? ??????")).toMatchObject({
    kind: "command",
    spec: { id: "agents.inspect" },
  });
  expect(parseCommand("????? ???????")).toMatchObject({
    kind: "command",
    spec: { id: "agents.stop" },
  });
  expect(parseCommand("???? ????? ???????")).toMatchObject({
    kind: "command",
    spec: { id: "agents.resume" },
  });
});

test("evolve queues a real native job for the evolution tool, Super Admin only", async () => {
  m.requireRole.mockResolvedValue({
    role: "super_admin",
    userId: owner.userId,
  });
  const result = await runCommand({ ...owner, text: "???? ????" });
  expect(result).toMatchObject({
    ok: true,
    command: "agents.evolve",
    queuedTask: { taskId: "task-1", projectId: "project-evo" },
  });
  expect(m.createTask).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      organizationId: "ws-a",
      projectId: "project-evo",
      payload: { tool: "daily_evolution_cycle", projectId: "project-evo" },
    })
  );

  m.createTask.mockClear();
  m.requireRole.mockResolvedValue(null);
  expect(await runCommand({ ...owner, text: "???? ????" })).toMatchObject({
    ok: false,
    error: "forbidden_role",
  });
  expect(m.createTask).not.toHaveBeenCalled();
});

test("nothing is queued while the emergency stop is on", async () => {
  m.stopped.mockResolvedValue(true);
  expect(await runCommand({ ...owner, text: "???? ??????" })).toMatchObject({
    ok: false,
    error: "emergency_stop",
  });
  expect(m.createTask).not.toHaveBeenCalled();
});

test("stop and resume are owner-only, recorded, and refused for an admin", async () => {
  expect(await runCommand({ ...owner, text: "????? ???????" })).toMatchObject({
    ok: true,
    data: { stopped: true },
  });
  expect(m.record).toHaveBeenCalledWith(
    "ws-a",
    "EMERGENCY_STOP",
    expect.stringContaining("owner-a")
  );
  expect(
    await runCommand({ ...owner, role: "admin", text: "??????? ???????" })
  ).toMatchObject({ ok: false, error: "forbidden_role" });
  expect(m.record).toHaveBeenCalledTimes(1);
});

test("native dispatch starts only after the authenticated command transaction commits", async () => {
  m.workspace.mockResolvedValue({
    organizationId: owner.organizationId,
    user: { id: owner.userId },
    role: owner.role,
  });
  let committed = false;
  m.scope.mockImplementation(async (_organizationId, work) => {
    const result = await work();
    expect(m.scheduler).not.toHaveBeenCalled();
    committed = true;
    return result;
  });
  m.scheduler.mockImplementation(async () => {
    expect(committed).toBe(true);
    return { ok: true, evidence: { checked: true } };
  });
  const response = await POST(
    new Request("http://localhost/api/agent/commands", {
      method: "POST",
      body: JSON.stringify({ command: "???? ??????" }),
    })
  );
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({
    command: "agents.inspect",
    data: {
      taskId: "task-1",
      ranNow: { ok: true, evidence: { checked: true } },
    },
  });
  expect(result).not.toHaveProperty("queuedTask");
  expect(m.scheduler).toHaveBeenCalledExactlyOnceWith(
    owner.organizationId,
    "task-1",
    owner.userId
  );
  expect(m.scope).toHaveBeenCalledExactlyOnceWith(
    { organizationId: owner.organizationId, userId: owner.userId },
    expect.any(Function)
  );
});

test("the platform check is assigned to the workspace's internal inspector", async () => {
  await runCommand({ ...owner, text: "???? ??????" });
  expect(m.inspector).toHaveBeenCalledExactlyOnceWith(owner.organizationId);
  expect(m.createTask).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ownerAgentId: "inspector-1",
      payload: {
        tool: "workspace_readiness_inspect",
        label: "Owner platform check",
      },
    })
  );
});

test("a disabled inspector stays disabled and no check is queued", async () => {
  m.inspector.mockResolvedValueOnce({
    ok: false,
    reason: "inspector_disabled",
  });
  const result = await runCommand({ ...owner, text: "???? ??????" });
  expect(result).toMatchObject({ ok: false, error: "inspector_unavailable" });
  expect(m.createTask).not.toHaveBeenCalled();
});

test("the evolution cycle does not touch the inspector", async () => {
  await runCommand({ ...owner, text: "???? ????" });
  expect(m.inspector).not.toHaveBeenCalled();
});

test("the full platform audit has its own command, matched before the inspector", () => {
  for (const text of ["???? ?????? ???????", "??? ?????? ??????", "full platform audit"]) {
    const parsed = parseCommand(text);
    expect(parsed).toMatchObject({ spec: { id: "agents.audit" } });
  }
  expect(parseCommand("???? ??????")).toMatchObject({ spec: { id: "agents.inspect" } });
});

test("the full audit is assigned to the audit agent and never to the inspector", async () => {
  const result = await runCommand({ ...owner, text: "???? ?????? ???????" });
  expect(result).toMatchObject({ ok: true, command: "agents.audit" });
  expect(m.auditor).toHaveBeenCalledExactlyOnceWith(owner.organizationId);
  expect(m.inspector).not.toHaveBeenCalled();
  expect(m.createTask).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ownerAgentId: "auditor-1",
      payload: expect.objectContaining({
        tool: "skill_run",
        skillId: "platform-audit",
        mode: "read_only",
      }),
    })
  );
});

test("the plain platform check still never reaches the audit agent", async () => {
  await runCommand({ ...owner, text: "???? ??????" });
  expect(m.auditor).not.toHaveBeenCalled();
  expect(m.inspector).toHaveBeenCalledOnce();
});

test("a disabled audit agent stays disabled and no audit is queued", async () => {
  m.auditor.mockResolvedValueOnce({ ok: false, reason: "audit_agent_disabled" });
  const result = await runCommand({ ...owner, text: "???? ?????? ???????" });
  expect(result).toMatchObject({ ok: false, error: "audit_agent_unavailable" });
  expect(m.createTask).not.toHaveBeenCalled();
});

test("the emergency stop blocks the full audit", async () => {
  m.stopped.mockResolvedValueOnce(true);
  const result = await runCommand({ ...owner, text: "???? ?????? ???????" });
  expect(result).toMatchObject({ ok: false, error: "emergency_stop" });
  expect(m.auditor).not.toHaveBeenCalled();
  expect(m.createTask).not.toHaveBeenCalled();
});

test("usage.status reports the entitlement plan, matching the header even with an owner testing grant", async () => {
  m.entitlements.mockResolvedValue({
    plan: "business",
    grant: "owner_testing",
    isPaid: true,
    canConnectIntegrations: true,
    canUseAgentMode: true,
    agentRunsRemaining: 4727,
    messagesLimit: 10000,
  });
  const { getWorkspaceBilling } = await import("@/lib/db/queries");
  vi.mocked(getWorkspaceBilling).mockResolvedValue({
    subscription: null,
    usage: { messages: 12, agentRuns: 273, webSearches: 0 },
  });
  const result = await runCommand({ ...owner, text: "?????????" });
  expect(result).toMatchObject({
    command: "usage.status",
    ok: true,
    message: "???? business. ??????? ??????: 273.",
    data: {
      plan: "business",
      grant: "owner_testing",
      agentRuns: 273,
      agentRunsRemaining: 4727,
    },
  });
});
