import { describe, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  reported: null as unknown,
  instructions: '"\\\n\u0000'.repeat(4000),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async (_org: string, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/db/skills", () => ({
  listWorkspaceSkills: async () => [],
  getWorkspaceSkillByName: async (organizationId: string, name: string) =>
    organizationId === "org-a" && ["writing", "design"].includes(name)
      ? { name, enabled: true, instructions: state.instructions }
      : null,
}));
vi.mock("@/lib/agents/emergency", () => ({
  isEmergencyStopped: async () => false,
}));
vi.mock("@/lib/agents/command-center", () => ({
  getTaskDispatchMetadata: async () => ({
    organizationId: "org-a",
    actorUserId: null,
  }),
  getTask: async () => ({ status: "running", payload: {} }),
  countExecutions: async () => 0,
  countCrashRecoveries: async () => 0,
  claimTask: async () => ({ ok: true }),
  startExecution: async () => ({ ok: true, execution: { id: "execution-a" } }),
  finishExecution: async () => undefined,
  reportTask: async () => true,
  reportLoadedSkill: async (_agent: unknown, input: unknown) => {
    state.reported = input;
    return true;
  },
  settleWorkerFailure: async () => true,
  settleWorkerSuccess: async (
    _agent: unknown,
    input: { taskId: string; evidence: object }
  ) => {
    state.reported = { taskId: input.taskId, ...input.evidence };
    return true;
  },
  latestExecution: async () => null,
}));
vi.mock("@/lib/agents/worker-lease", () => ({
  HEARTBEAT_MS: 30_000,
  LEASE_MS: 90_000,
  heartbeat: async () => ({ id: "execution-a" }),
  idempotencyKey: () => "key",
  leaseDeadline: () => new Date(),
}));

import {
  completedSkillSnapshot,
  skillSnapshotSchema,
} from "@/lib/agents/skill-snapshot";
import { toolPayloadFor } from "@/lib/agents/tool-payload";
import { runTask } from "@/lib/agents/worker";

describe("scheduled load_skill evidence", () => {
  test("passes the full snapshot to durable reporting and returns it", async () => {
    const payload = toolPayloadFor("load_skill", {
      name: "writing",
      organizationId: "other",
    });
    const outcome = await runTask(
      { id: "agent-a", organizationId: "org-a", allowedTools: ["load_skill"] },
      { taskId: "task-a", tool: "load_skill", payload }
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.evidence).toEqual({
      name: "writing",
      instructions: state.instructions,
    });
    expect(state.reported).not.toBeNull();
    expect(state.reported).toMatchObject({
      name: "writing",
      instructions: state.instructions,
    });
  });

  test("keeps an ordered bundle intact in its completed snapshot", async () => {
    const payload = toolPayloadFor("load_skill", {
      names: ["design", "writing"],
    });
    const outcome = await runTask(
      { id: "agent-a", organizationId: "org-a", allowedTools: ["load_skill"] },
      { taskId: "task-a", tool: "load_skill", payload }
    );
    expect(outcome.ok).toBe(true);
    const skills = ["design", "writing"].map((name) => ({
      name,
      instructions: state.instructions,
    }));
    expect(outcome.evidence).toEqual({ skills });
    const stored = skillSnapshotSchema.parse(state.reported);
    const evidence = JSON.stringify({ tool: "load_skill", result: stored });
    expect(evidence.length).toBeGreaterThan(8000);
    expect(
      completedSkillSnapshot(
        { status: "completed", evidence },
        { status: "succeeded", tool: "load_skill" }
      )
    ).toEqual({ skills });
    expect(
      completedSkillSnapshot(
        { status: "completed", evidence },
        { status: "failed", tool: "load_skill" }
      )
    ).toBeNull();
  });

  test("does not report a partial snapshot after a missing skill", async () => {
    state.reported = null;
    const outcome = await runTask(
      { id: "agent-a", organizationId: "org-a", allowedTools: ["load_skill"] },
      {
        taskId: "task-a",
        tool: "load_skill",
        payload: { names: ["design", "other"] },
      }
    );
    expect(outcome).toMatchObject({ ok: false, error: "skill_not_found" });
    expect(state.reported).toBeNull();
  });
});
