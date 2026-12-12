import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));

const state = { live: 0, throws: false, created: 0 };

vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async (
    _organizationId: string,
    work: () => Promise<unknown>
  ) => work(),
}));
vi.mock("@/lib/agents/executor-liveness", () => ({
  liveExecutorCount: async () => {
    if (state.throws) throw new Error("db down");
    return state.live;
  },
}));
vi.mock("@/lib/agents/worker", () => ({ executionReport: async () => null }));
vi.mock("@/lib/agents/command-center", () => ({
  createTask: async (input: Record<string, unknown>) => {
    state.created += 1;
    return {
      id: "0b7f0c74-7f1e-4a0e-9c1a-6d0a1f3c9e21",
      status: "pending",
      approvalRequired: false,
      ...input,
    };
  },
  getTask: async () => null,
  listTasks: async () => [],
}));

import { createCommanderTools } from "@/lib/ai/tools/commander";

const run = async () =>
  (await createCommanderTools({
    organizationId: "org-1",
    userId: "user-alpha-1",
    canManage: true,
  }).createExecutionTask.execute!(
    { title: "Run this Python", instruction: "print(sum(range(10)))" },
    { toolCallId: "c1", messages: [] } as never
  )) as Record<string, unknown>;

describe("createExecutionTask never queues work nobody can claim", () => {
  test("no live executor: nothing is created and the model gets an explicit null output", async () => {
    state.live = 0;
    state.created = 0;
    const result = await run();
    expect(result).toMatchObject({
      ok: false,
      queued: false,
      reason: "no_live_executor",
      output: null,
    });
    expect(String(result.error)).toMatch(/NOT run and NOT queued/);
    expect(state.created).toBe(0);
  });

  test("a liveness read that fails is treated as no executor", async () => {
    state.throws = true;
    state.created = 0;
    const result = await run();
    state.throws = false;
    expect(result.reason).toBe("no_live_executor");
    expect(state.created).toBe(0);
  });

  test("a live executor: the task is queued and still carries output null", async () => {
    state.live = 1;
    state.created = 0;
    const result = await run();
    expect(result).toMatchObject({ ok: true, status: "pending", output: null });
    expect(state.created).toBe(1);
  });
});
