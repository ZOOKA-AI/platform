import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  getTask: vi.fn(),
  taskActorCanExecute: vi.fn(),
  failPendingTask: vi.fn(),
  scopes: [] as Array<{ organizationId: string; userId: string | null }>,
}));
vi.mock("@/lib/agents/command-center", () => state);
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async (
    organizationId: string,
    work: () => Promise<unknown>,
    userId: string | null
  ) => {
    state.scopes.push({ organizationId, userId });
    return work();
  },
}));

import { parkPendingTaskInActorScope } from "@/lib/agents/dispatch-park";

const ORG = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-1111-4111-8111-111111111111";
const metadata = {
  id: "dddddddd-1111-4111-8111-111111111111",
  organizationId: ORG,
  actorUserId: A,
  ownerAgentId: null,
};
const tool = "github_repo_inspect";

beforeEach(() => {
  vi.resetAllMocks();
  state.scopes = [];
  state.taskActorCanExecute.mockResolvedValue(true);
  state.getTask.mockResolvedValue({
    ...metadata,
    status: "pending",
    payload: { tool },
  });
  state.failPendingTask.mockResolvedValue({ id: metadata.id });
});

describe("standalone dispatch parking", () => {
  it("enters the exact persisted actor and writes through the guarded task helper", async () => {
    expect(await parkPendingTaskInActorScope(metadata, tool, "no agent")).toBe(
      true
    );
    expect(state.scopes).toEqual([{ organizationId: ORG, userId: A }]);
    expect(state.getTask).toHaveBeenCalledWith({
      organizationId: ORG,
      taskId: metadata.id,
      viewerUserId: A,
    });
    expect(state.failPendingTask).toHaveBeenCalledWith({
      organizationId: ORG,
      taskId: metadata.id,
      viewerUserId: A,
      status: "blocked",
      reason: "no agent",
    });
  });

  it("refuses revoked membership before reading or updating task evidence", async () => {
    state.taskActorCanExecute.mockResolvedValue(false);
    expect(await parkPendingTaskInActorScope(metadata, tool, "no agent")).toBe(
      false
    );
    expect(state.getTask).not.toHaveBeenCalled();
    expect(state.failPendingTask).not.toHaveBeenCalled();
  });

  it.each([
    { actorUserId: B },
    { ownerAgentId: "different-agent" },
    { status: "in_progress" },
    { payload: { tool: "connector_read" } },
  ])("refuses a changed selection %j", async (change) => {
    state.getTask.mockResolvedValue({
      ...metadata,
      status: "pending",
      payload: { tool },
      ...change,
    });
    expect(await parkPendingTaskInActorScope(metadata, tool, "no agent")).toBe(
      false
    );
    expect(state.failPendingTask).not.toHaveBeenCalled();
  });

  it("never infers a legacy actor and uses the operational-only viewer predicate", async () => {
    state.getTask.mockResolvedValue(null);
    expect(
      await parkPendingTaskInActorScope(
        { ...metadata, actorUserId: null },
        tool,
        "no agent"
      )
    ).toBe(false);
    expect(state.getTask).toHaveBeenCalledWith({
      organizationId: ORG,
      taskId: metadata.id,
      viewerUserId: null,
    });
    expect(state.failPendingTask).not.toHaveBeenCalled();
  });
});
