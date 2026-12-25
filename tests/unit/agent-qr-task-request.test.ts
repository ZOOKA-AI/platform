import { beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  resolveCaller: vi.fn(),
  canManage: vi.fn(),
  scope: vi.fn(),
  stopped: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  known: vi.fn(),
  system: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: h.resolveCaller,
  canManage: h.canManage,
  callerOrganizationId: (caller: { organizationId: string }) =>
    caller.organizationId,
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
  forbidden: (error: string) => Response.json({ error }, { status: 403 }),
  badRequest: (error: string) => Response.json({ error }, { status: 400 }),
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/tenant", () => ({ tenantScopeEnabled: h.scope }));
vi.mock("@/lib/agents/emergency", () => ({ isEmergencyStopped: h.stopped }));
vi.mock("@/lib/agents/command-center", () => ({
  listAgents: h.list,
  createTask: h.create,
}));
vi.mock("@/lib/agents/agent-tools", () => ({ isKnownTool: h.known }));
vi.mock("@/lib/agents/agent-visibility", () => ({ isSystemAgent: h.system }));

import { POST } from "@/app/api/agents/registry/[agentId]/requests/route";

const id = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const agent = {
  id,
  organizationId: "workspace-a",
  slug: "my-agent",
  displayName: "My agent",
  role: "assistant",
  status: "active",
  environment: "preview",
  allowedTools: ["workspace_readiness_inspect"],
};
function request(
  body: unknown = { instruction: "Prepare a readiness report" },
  agentId = id
) {
  return POST(
    new Request(`http://localhost/api/agents/registry/${agentId}/requests`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ agentId }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.resolveCaller.mockResolvedValue({
    kind: "owner",
    userId: "user-owner-1",
    role: "owner",
    organizationId: "workspace-a",
  });
  h.canManage.mockReturnValue(true);
  h.scope.mockReturnValue(true);
  h.stopped.mockResolvedValue(false);
  h.list.mockResolvedValue([agent]);
  h.create.mockResolvedValue({ id: taskId });
  h.known.mockReturnValue(true);
  h.system.mockReturnValue(false);
});

describe("in-workspace agent requests", () => {
  test("requires auth and owner/admin", async () => {
    h.resolveCaller.mockResolvedValueOnce(null);
    expect((await request()).status).toBe(401);
    h.canManage.mockReturnValueOnce(false);
    expect((await request()).status).toBe(403);
    expect(h.create).not.toHaveBeenCalled();
  });

  test("fails closed when isolation is off or emergency stop is active", async () => {
    h.scope.mockReturnValueOnce(false);
    expect((await request()).status).toBe(503);
    h.stopped.mockResolvedValueOnce(true);
    expect((await request()).status).toBe(403);
    expect(h.create).not.toHaveBeenCalled();
  });

  test("foreign, missing and internal agents cannot be targeted", async () => {
    h.list.mockResolvedValueOnce([{ ...agent, organizationId: "workspace-b" }]);
    expect((await request()).status).toBe(404);
    h.list.mockResolvedValueOnce([]);
    expect((await request()).status).toBe(404);
    h.system.mockReturnValueOnce(true);
    expect((await request()).status).toBe(404);
    expect(h.list).toHaveBeenCalledWith("workspace-a");
    expect(h.create).not.toHaveBeenCalled();
  });

  test("no disabled, unassigned, unknown tool or invalid environment", async () => {
    for (const patch of [
      { status: "disabled" },
      { allowedTools: [] },
      { environment: "unknown" },
    ]) {
      h.list.mockResolvedValueOnce([{ ...agent, ...patch }]);
      expect((await request()).status).toBe(409);
    }
    h.known.mockReturnValueOnce(false);
    expect((await request()).status).toBe(409);
    expect(h.create).not.toHaveBeenCalled();
  });

  test("rejects any caller-supplied scope, approval, payload or environment", async () => {
    for (const extras of [
      { organizationId: "workspace-b" },
      { approvalRequired: false },
      { payload: { tool: "other" } },
      { environment: "production" },
    ]) {
      expect((await request({ instruction: "Report", ...extras })).status).toBe(
        400
      );
    }
    expect((await request({ instruction: "" })).status).toBe(400);
    expect(h.create).not.toHaveBeenCalled();
  });

  test("queues exactly one explicit approval-gated task in the caller's workspace", async () => {
    const response = await request();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      taskId,
      status: "queued_for_approval",
    });
    expect(h.create).toHaveBeenCalledOnce();
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "workspace-a",
        ownerAgentId: id,
        instruction: "Prepare a readiness report",
        environment: "preview",
        approvalRequired: true,
        payload: { tool: "workspace_readiness_inspect" },
      })
    );
  });
});
