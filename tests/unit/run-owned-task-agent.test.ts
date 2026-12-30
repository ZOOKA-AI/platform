import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getTask: vi.fn(),
  dispatchMetadata: vi.fn(),
  scope: vi.fn((_org: string, work: () => unknown, _actor?: string | null) =>
    work()
  ),
  agentIdentityForTask: vi.fn(),
  firstAgentIdentityWithTool: vi.fn(),
  runTask: vi.fn(),
  settleRefusedTask: vi.fn(),
}));

vi.mock("@/lib/agents/command-center", () => ({
  getTask: mocks.getTask,
  getTaskDispatchMetadata: mocks.dispatchMetadata,
  agentIdentityForTask: mocks.agentIdentityForTask,
  firstAgentIdentityWithTool: mocks.firstAgentIdentityWithTool,
  settleRefusedTask: mocks.settleRefusedTask,
}));
vi.mock("@/lib/agents/admission", () => ({
  admittedStep:
    (org: string, actor?: string | null) => (work: () => Promise<unknown>) =>
      mocks.scope(org, work, actor),
  admitWorkspaceRun: async () => true,
}));
vi.mock("@/lib/agents/tool-payload", () => ({
  toolPayloadFor: (_t: string, p: unknown) => p,
}));
vi.mock("@/lib/agents/worker", () => ({
  WORKER_TOOLS: {
    workspace_readiness_inspect: { name: "workspace_readiness_inspect" },
    connector_read: { name: "connector_read" },
  },
  runTask: mocks.runTask,
}));

import { runOwnedTask, taskStatusAfterRun } from "@/lib/agents/run-owned-task";

const task = (ownerAgentId: string | null) => ({
  id: "t1",
  ownerAgentId,
  payload: { tool: "workspace_readiness_inspect", label: "x" },
});

describe("runOwnedTask agent choice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dispatchMetadata.mockResolvedValue({ actorUserId: null });
    mocks.runTask.mockResolvedValue({ ok: true, status: "completed" });
  });

  it("runs an unassigned task as an active agent that is assigned the tool", async () => {
    mocks.getTask.mockResolvedValue(task(null));
    mocks.firstAgentIdentityWithTool.mockResolvedValue({
      id: "agent-with-tool",
    });
    await runOwnedTask("org-1", "t1");
    expect(mocks.firstAgentIdentityWithTool).toHaveBeenCalledWith(
      "org-1",
      "workspace_readiness_inspect"
    );
    expect(mocks.agentIdentityForTask).not.toHaveBeenCalled();
    expect(mocks.runTask.mock.calls[0][0]).toEqual({ id: "agent-with-tool" });
  });

  it("refuses an unassigned task plainly when no active agent has the tool", async () => {
    mocks.getTask.mockResolvedValue(task(null));
    mocks.firstAgentIdentityWithTool.mockResolvedValue(null);
    const result = await runOwnedTask("org-1", "t1");
    expect(result).toMatchObject({
      ok: false,
      status: "rejected",
      error: "no_agent_with_tool",
    });
    expect(mocks.runTask).not.toHaveBeenCalled();
  });

  it("prepares in the recorded actor scope and passes separate phases to the worker", async () => {
    const actor = "aaaaaaaa-1111-4111-8111-111111111111";
    mocks.dispatchMetadata.mockResolvedValue({ actorUserId: actor });
    mocks.getTask.mockResolvedValue({
      ...task("agent-a"),
      payload: { tool: "connector_read" },
    });
    mocks.agentIdentityForTask.mockResolvedValue({ id: "agent-a" });
    await runOwnedTask("org-1", "t1", actor);
    expect(mocks.scope).toHaveBeenCalledTimes(1);
    expect(mocks.scope).toHaveBeenCalledWith(
      "org-1",
      expect.any(Function),
      actor
    );
    expect(mocks.getTask).toHaveBeenCalledWith({
      organizationId: "org-1",
      taskId: "t1",
      viewerUserId: actor,
    });
    const input = mocks.runTask.mock.calls[0][1] as {
      step: (perform: () => Promise<number>) => Promise<number>;
    };
    await expect(input.step(async () => 1)).resolves.toBe(1);
    expect(mocks.scope).toHaveBeenLastCalledWith(
      "org-1",
      expect.any(Function),
      actor
    );
  });

  it("does not substitute the signed-in caller for a different recorded actor", async () => {
    mocks.dispatchMetadata.mockResolvedValue({ actorUserId: "actor-a" });
    await expect(runOwnedTask("org-1", "t1", "actor-b")).resolves.toMatchObject(
      { ok: false, error: "task_not_found" }
    );
    expect(mocks.getTask).not.toHaveBeenCalled();
    expect(mocks.runTask).not.toHaveBeenCalled();
  });

  it("keeps an assigned task on its own agent, never substituting another", async () => {
    mocks.getTask.mockResolvedValue(task("agent-a"));
    mocks.agentIdentityForTask.mockResolvedValue(null);
    const result = await runOwnedTask("org-1", "t1");
    expect(mocks.agentIdentityForTask).toHaveBeenCalledWith("org-1", "agent-a");
    expect(mocks.firstAgentIdentityWithTool).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, error: "no_agent_identity" });
  });
});

describe("taskStatusAfterRun", () => {
  beforeEach(() => vi.clearAllMocks());

  it("closes a task refused for a reason waiting cannot fix, so screens agree", async () => {
    mocks.settleRefusedTask.mockResolvedValue("failed");
    const status = await taskStatusAfterRun("org-1", "t1", {
      ok: false,
      error: "no_agent_with_tool",
    });
    expect(mocks.settleRefusedTask).toHaveBeenCalledWith({
      organizationId: "org-1",
      taskId: "t1",
      reason: "no_agent_with_tool",
      viewerUserId: null,
    });
    expect(status).toBe("failed");
  });

  it("leaves a task pending when the refusal can clear by itself", async () => {
    mocks.getTask.mockResolvedValue({ status: "pending" });
    const status = await taskStatusAfterRun("org-1", "t1", {
      ok: false,
      error: "emergency_stop",
    });
    expect(mocks.settleRefusedTask).not.toHaveBeenCalled();
    expect(status).toBe("pending");
  });

  it("never touches a task that ran", async () => {
    mocks.getTask.mockResolvedValue({ status: "completed" });
    expect(
      await taskStatusAfterRun("org-1", "t1", { ok: true, status: "completed" })
    ).toBe("completed");
    expect(mocks.settleRefusedTask).not.toHaveBeenCalled();
  });
});
