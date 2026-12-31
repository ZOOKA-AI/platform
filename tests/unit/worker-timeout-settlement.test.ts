import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Exercise the real worker, with deterministic provider and persistence doubles.
// No credentials, external calls, or production database are needed.
const state = vi.hoisted(() => ({
  behavior: "success" as
    | "success"
    | "failure"
    | "late_success"
    | "late_failure"
    | "late_throw"
    | "never"
    | "throw_secret"
    | "failure_secret"
    | "late_failure_secret"
    | "audit_partial",
  beats: 0,
  settleRejected: false,
  settleThrows: false,
  failureThrows: 0,
  cancelAtSettlement: false,
  cancelled: false,
  ownsLease: true,
  slowSettlement: false,
  stopped: false,
  approval: "none" as "none" | "pending" | "approved" | "rejected",
  approvalDelay: 0,
  claimDelay: 0,
  toolDelay: 0,
  stepId: 0,
  events: [] as Array<{ action: string; stepId: number }>,
  claimed: 0,
  ran: 0,
  started: 0,
  reports: [] as Array<{ status: string; evidence?: string }>,
  finished: [] as Array<{
    status: string;
    error?: string;
    resultSummary?: string;
  }>,
}));

const tool = vi.hoisted(() => (name: string) => ({
  name,
  readOnly: true,
  timeoutMs: 1000,
  maxAttempts: 1,
  description: name,
  async run({ signal }: { signal: AbortSignal }) {
    state.ran += 1;
    if (state.toolDelay) {
      vi.advanceTimersByTime(state.toolDelay);
    }
    if (state.behavior === "never") {
      // An empty race stays pending even after the worker signals cancellation.
      await Promise.race([]);
    }
    if (state.behavior.startsWith("late") && !signal.aborted) {
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
    if (state.behavior === "audit_partial") {
      return {
        ok: false as const,
        error: "skill_steps_failed",
        summary:
          "[platform-audit] Platform Audit: 2/4 steps passed. github_repo_inspect: private_marker_must_not_escape; vercel_deployment_inspect: not_connected",
      };
    }
    if (
      state.behavior === "failure_secret" ||
      state.behavior === "late_failure_secret"
    ) {
      return {
        ok: false as const,
        summary: "private_marker_must_not_escape",
        error: "private_marker_must_not_escape",
      };
    }
    if (state.behavior === "throw_secret") {
      throw new Error("private_marker_must_not_escape");
    }
    if (state.behavior === "late_throw") {
      throw new Error("late exception");
    }
    if (state.behavior === "failure" || state.behavior === "late_failure") {
      return {
        ok: false as const,
        summary: "provider failed",
        error: "provider_failure",
      };
    }
    return {
      ok: true as const,
      summary: "provider success",
      evidence: { done: true },
    };
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/emergency", () => ({
  isEmergencyStopped: async () => state.stopped,
}));
vi.mock("@/lib/agents/command-center", () => ({
  getTaskDispatchMetadata: async ({
    organizationId,
    taskId,
  }: {
    organizationId: string;
    taskId: string;
  }) =>
    organizationId === "org-a"
      ? { id: taskId, organizationId, actorUserId: null }
      : null,
  taskActorCanExecute: async () => false,
  getTask: async ({ organizationId }: { organizationId: string }) => {
    if (organizationId !== "org-a") {
      return null;
    }
    if (state.ran && state.slowSettlement) {
      await new Promise<void>((resolve) => setTimeout(resolve, 1500));
    }
    return {
      payload: null,
      status: state.ran
        ? state.cancelled
          ? "cancelled"
          : "in_progress"
        : "pending",
    };
  },
  countExecutions: async () => 0,
  countCrashRecoveries: async () => 0,
  claimTask: async () => {
    state.events.push({ action: "claim", stepId: state.stepId });
    state.claimed += 1;
    if (state.claimDelay) {
      vi.advanceTimersByTime(state.claimDelay);
    }
    return { ok: true };
  },
  startExecution: async () => {
    state.started += 1;
    return { ok: true, execution: { id: "execution-a" } };
  },
  finishExecution: async (input: (typeof state.finished)[number]) => {
    if (!state.ownsLease) {
      return null;
    }
    state.finished.push(input);
    return { id: "execution-a" };
  },
  reportTask: async (
    _agent: unknown,
    input: (typeof state.reports)[number]
  ) => {
    state.reports.push(input);
    return true;
  },
  reportLoadedSkill: async () => true,
  settleWorkerFailure: async (
    _agent: unknown,
    input: { status: string; error: string; evidence: string; summary?: string }
  ) => {
    if (state.failureThrows > 0) {
      state.failureThrows -= 1;
      throw new Error("private_marker_must_not_escape");
    }
    if (!state.ownsLease) {
      return false;
    }
    state.finished.push({
      status: input.status,
      error: input.error,
      resultSummary: input.summary,
    });
    state.reports.push({ status: "failed", evidence: input.evidence });
    return true;
  },
  settleWorkerSuccess: async (_agent: unknown, input: { summary: string }) => {
    if (state.settleThrows) {
      throw new Error("private_marker_must_not_escape");
    }
    if (state.cancelAtSettlement) {
      state.cancelled = true;
      return false;
    }
    if (!state.ownsLease || state.settleRejected) {
      return false;
    }
    state.reports.push({ status: "completed" });
    state.finished.push({ status: "succeeded", resultSummary: input.summary });
    return true;
  },
  requestTaskApproval: async () => {
    state.events.push({ action: "approval", stepId: state.stepId });
    if (state.approvalDelay) {
      vi.advanceTimersByTime(state.approvalDelay);
    }
    return { outcome: state.approval };
  },
  latestExecution: async () => null,
}));
vi.mock("@/lib/agents/agent-tools", () => ({
  agentAllowsTool: (
    { allowedTools }: { allowedTools: string[] | null },
    name: string
  ) => allowedTools === null || allowedTools?.includes(name),
  permissionsRequiringApproval: () =>
    state.approval === "none" ? [] : ["spend"],
}));
vi.mock("@/lib/agents/worker-lease", () => ({
  HEARTBEAT_MS: 30_000,
  LEASE_MS: 90_000,
  heartbeat: async () => {
    state.beats += 1;
    return state.ownsLease ? { id: "execution-a" } : null;
  },
  idempotencyKey: () => "attempt-a",
  leaseDeadline: () => new Date(),
}));
vi.mock("@/lib/agents/worker-tools/github-inspect", () => ({
  githubRepoInspect: tool("github_repo_inspect"),
  githubRepoProbe: tool("github_repo_probe"),
}));
vi.mock("@/lib/agents/worker-tools/vercel-inspect", () => ({
  vercelDeploymentInspect: tool("vercel_deployment_inspect"),
}));
vi.mock("@/lib/agents/worker-tools/project-document", () => ({
  projectDocumentCreate: tool("project_document_create"),
}));
vi.mock("@/lib/agents/worker-tools/studio-promo", () => ({
  studioPromoVideo: tool("studio_promo_video"),
}));
vi.mock("@/lib/agents/worker-tools/studio-ai-generate", () => ({
  studioAiGenerate: tool("studio_ai_generate"),
}));
vi.mock("@/lib/agents/worker-tools/workspace-readiness", () => ({
  workspaceReadinessInspect: tool("workspace_readiness_inspect"),
}));
vi.mock("@/lib/agents/worker-tools/load-skill", () => ({
  loadSkill: tool("load_skill"),
}));
vi.mock("@/lib/agents/worker-tools/daily-evolution", () => ({
  dailyEvolutionCycle: tool("daily_evolution_cycle"),
}));
vi.mock("@/lib/agents/worker-tools/skill-run", () => ({
  skillRun: tool("skill_run"),
}));
vi.mock("@/lib/agents/worker-tools/connectors", () => ({
  connectorCatalog: tool("connector_catalog"),
  connectorLink: tool("connector_link"),
  connectorRead: tool("connector_read"),
  connectorStatus: tool("connector_status"),
}));
vi.mock("@/lib/agents/worker-tools/browser-task", () => ({
  browserTaskRun: tool("browser_task_run"),
}));
vi.mock("@/lib/agents/worker-tools/studio-media", () => ({
  studioAssetList: tool("studio_asset_list"),
  studioAudioEdit: tool("studio_audio_edit"),
  studioBackgroundRemove: tool("studio_background_remove"),
  studioImageEdit: tool("studio_image_edit"),
  studioNarration: tool("studio_narration"),
  studioVideoRender: tool("studio_video_render"),
}));

import { runTask } from "@/lib/agents/worker";

const agent = {
  id: "agent-a",
  organizationId: "org-a",
  allowedTools: ["skill_run"],
};
const input = { taskId: "task-a", tool: "skill_run" };

beforeEach(() => {
  vi.useFakeTimers();
  state.behavior = "success";
  state.beats = 0;
  state.settleRejected = false;
  state.settleThrows = false;
  state.failureThrows = 0;
  state.cancelAtSettlement = false;
  state.cancelled = false;
  state.ownsLease = true;
  state.slowSettlement = false;
  state.stopped = false;
  state.approval = "none";
  state.approvalDelay = 0;
  state.claimDelay = 0;
  state.toolDelay = 0;
  state.stepId = 0;
  state.events = [];
  state.claimed = 0;
  state.ran = 0;
  state.started = 0;
  state.reports = [];
  state.finished = [];
});

afterEach(() => {
  vi.useRealTimers();
});

async function runTimed() {
  const pending = runTask(agent, input);
  await vi.advanceTimersByTimeAsync(2000);
  return pending;
}

describe("worker tool deadline and settlement", () => {
  test.each(["dispatch_timeout", "emergency_stop"])(
    "rechecks %s after waiting for admission before approval or claim",
    async (error) => {
      state.approval = "approved";
      const outcome = await runTask(agent, {
        ...input,
        dispatchDeadline: performance.now() + 50,
        admission: async () => {
          if (error === "dispatch_timeout") {
            vi.advanceTimersByTime(50);
          } else {
            state.stopped = true;
          }
          return true;
        },
      });
      expect(outcome).toMatchObject({
        ok: false,
        status: "rejected",
        executionId: null,
        error,
      });
      expect(state.events).toEqual([]);
      expect(state.started).toBe(0);
      expect(state.ran).toBe(0);
    }
  );

  test("checks the approved payload and claims in the same admitted step", async () => {
    state.approval = "approved";
    const outcome = await runTask(agent, {
      ...input,
      step: async (work) => {
        state.stepId += 1;
        return work();
      },
      admission: async () => {
        state.events.push({ action: "admission", stepId: state.stepId });
        return true;
      },
    });
    expect(outcome.ok).toBe(true);
    expect(state.events.map((event) => event.action)).toEqual([
      "admission",
      "approval",
      "claim",
    ]);
    expect(new Set(state.events.map((event) => event.stepId)).size).toBe(1);
  });

  test.each([
    ["pending", "awaiting_approval", "approval_required"],
    ["rejected", "rejected", "approval_rejected"],
  ] as const)(
    "a %s approval leaves the task unclaimed",
    async (approval, status, error) => {
      state.approval = approval;
      const outcome = await runTask(agent, {
        ...input,
        admission: async () => true,
      });
      expect(outcome).toMatchObject({
        ok: false,
        status,
        error,
        executionId: null,
      });
      expect(state.claimed).toBe(0);
      expect(state.started).toBe(0);
      expect(state.ran).toBe(0);
    }
  );

  test("a slow approval lock cannot start a claim past the deadline", async () => {
    state.approval = "approved";
    state.approvalDelay = 50;
    const outcome = await runTask(agent, {
      ...input,
      dispatchDeadline: performance.now() + 50,
    });
    expect(outcome).toMatchObject({
      status: "rejected",
      error: "dispatch_timeout",
      executionId: null,
    });
    expect(state.claimed).toBe(0);
    expect(state.ran).toBe(0);
  });

  test.each([
    ["dispatch_timeout", "timed_out"],
    ["emergency_stop", "failed"],
  ] as const)(
    "settles %s after claim without starting tool I/O",
    async (error, status) => {
      let delayed = false;
      const outcome = await runTask(agent, {
        ...input,
        dispatchDeadline: performance.now() + 50,
        step: async (work) => {
          if (state.started && !delayed) {
            delayed = true;
            if (error === "dispatch_timeout") {
              vi.advanceTimersByTime(50);
            } else {
              state.stopped = true;
            }
          }
          return work();
        },
      });
      expect(outcome).toMatchObject({
        ok: false,
        status,
        error,
        executionId: "execution-a",
      });
      expect(state.finished).toEqual([
        expect.objectContaining({ status, error }),
      ]);
      expect(state.reports).toHaveLength(1);
      expect(state.ran).toBe(0);
    }
  );

  test("a slow task lock expires before execution and rolls back the claim", async () => {
    state.claimDelay = 50;
    let rolledBack = false;
    const outcome = await runTask(agent, {
      ...input,
      dispatchDeadline: performance.now() + 50,
      step: async (work) => {
        try {
          return await work();
        } catch (error) {
          rolledBack = true;
          throw error;
        }
      },
    });
    expect(outcome).toMatchObject({
      status: "rejected",
      error: "dispatch_timeout",
      executionId: null,
    });
    expect(rolledBack).toBe(true);
    expect(state.started).toBe(0);
    expect(state.ran).toBe(0);
  });

  test("a started tool keeps its own timeout when the dispatch window closes", async () => {
    state.toolDelay = 100;
    const outcome = await runTask(agent, {
      ...input,
      dispatchDeadline: performance.now() + 50,
    });
    expect(outcome).toMatchObject({ ok: true, status: "completed" });
    expect(state.ran).toBe(1);
    expect(state.finished).toEqual([
      expect.objectContaining({ status: "succeeded" }),
    ]);
  });

  test.each(["late_success", "late_failure", "late_throw"] as const)(
    "a %s result after abort is timed out, never success",
    async (behavior) => {
      state.behavior = behavior;
      const result = await runTimed();
      expect(result).toMatchObject({
        ok: false,
        status: "timed_out",
        error: "timeout",
      });
      expect(result.evidence).toBeUndefined();
      expect(state.finished).toEqual([
        expect.objectContaining({
          status: "timed_out",
          error: "timeout_after_1000ms",
        }),
      ]);
      expect(state.reports).toEqual([
        expect.objectContaining({ status: "failed" }),
      ]);
      expect(state.reports[0].evidence).not.toContain("provider success");
      expect(state.started).toBe(1);
      expect(state.ran).toBe(1);
    }
  );

  test("persisted cancellation outranks a late fulfilled result", async () => {
    state.behavior = "late_success";
    state.cancelled = true;
    expect(await runTimed()).toMatchObject({ ok: false, status: "cancelled" });
    expect(state.finished).toEqual([
      expect.objectContaining({ status: "cancelled" }),
    ]);
    expect(state.reports).toEqual([]);
  });

  test("cancelled late tool results do not leak their summary", async () => {
    state.behavior = "late_failure_secret";
    state.cancelled = true;
    const outcome = await runTimed();
    expect(outcome).toMatchObject({ ok: false, status: "cancelled" });
    expect(
      JSON.stringify({
        outcome,
        reports: state.reports,
        finished: state.finished,
      })
    ).not.toContain("private_marker_must_not_escape");
  });

  test("a recovered lease is not settled by an old worker", async () => {
    state.behavior = "late_success";
    state.ownsLease = false;
    expect(await runTimed()).toMatchObject({
      ok: false,
      status: "failed",
      error: "settlement_rejected",
    });
    expect(state.finished).toEqual([]);
    expect(state.reports).toEqual([]);
  });

  test("a tool that ignores abort stops renewing its lease", async () => {
    state.behavior = "never";
    const run = runTask(agent, input);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await run).toMatchObject({ status: "timed_out", error: "timeout" });
    expect(state.beats).toBe(0);
  });

  test("cancellation during settlement closes execution as cancelled", async () => {
    state.cancelAtSettlement = true;
    expect(await runTask(agent, input)).toMatchObject({
      ok: false,
      status: "cancelled",
      error: "cancelled_during_settlement",
    });
    expect(state.finished).toEqual([
      expect.objectContaining({ status: "cancelled" }),
    ]);
    expect(state.reports).toEqual([]);
  });

  test("a rejected durable settlement never returns success", async () => {
    state.settleRejected = true;
    expect(await runTask(agent, input)).toMatchObject({
      ok: false,
      status: "failed",
      error: "settlement_rejected",
    });
    expect(state.reports).toEqual([]);
    expect(state.finished).toEqual([]);
  });

  test("a normal successful tool still completes", async () => {
    expect(await runTask(agent, input)).toMatchObject({
      ok: true,
      status: "completed",
    });
    expect(state.finished).toEqual([
      expect.objectContaining({ status: "succeeded" }),
    ]);
    expect(state.reports).toEqual([
      expect.objectContaining({ status: "completed" }),
    ]);
  });

  test("settlement latency is not counted as tool runtime", async () => {
    state.slowSettlement = true;
    expect(await runTimed()).toMatchObject({ ok: true, status: "completed" });
    expect(state.finished).toEqual([
      expect.objectContaining({ status: "succeeded" }),
    ]);
  });

  test("partial platform audit keeps validated step names and redacts unknown errors", async () => {
    state.behavior = "audit_partial";
    const outcome = await runTask(
      { ...agent, allowedTools: ["skill_run"] },
      { taskId: "task-a", tool: "skill_run" }
    );
    expect(outcome).toMatchObject({
      ok: false,
      error: "skill_steps_failed",
      summary:
        "[platform-audit] Platform Audit: 2/4 steps passed. github_repo_inspect: tool_failed; vercel_deployment_inspect: not_connected",
    });
    expect(JSON.stringify(outcome)).not.toContain(
      "private_marker_must_not_escape"
    );
  });

  test("failed tool results do not disclose returned provider text", async () => {
    state.behavior = "failure_secret";
    const outcome = await runTask(agent, input);
    expect(outcome).toMatchObject({
      ok: false,
      status: "failed",
      error: "tool_failed",
    });
    expect(
      JSON.stringify({
        outcome,
        reports: state.reports,
        finished: state.finished,
      })
    ).not.toContain("private_marker_must_not_escape");
  });

  test("persistent settlement errors return a fixed failure without leaking", async () => {
    state.behavior = "failure";
    state.failureThrows = 2;
    const outcome = await runTask(agent, input);
    expect(outcome).toMatchObject({
      ok: false,
      status: "failed",
      error: "settlement_failed",
    });
    expect(state.ran).toBe(1);
    expect(state.finished).toHaveLength(0);
    expect(state.reports).toHaveLength(0);
    expect(JSON.stringify(outcome)).not.toContain(
      "private_marker_must_not_escape"
    );
  });

  test("transient failure settlement does not rerun the tool", async () => {
    state.behavior = "failure";
    state.failureThrows = 1;
    const outcome = await runTask(agent, input);
    expect(outcome).toMatchObject({
      ok: false,
      status: "failed",
      error: "settlement_failed",
    });
    expect(state.ran).toBe(1);
    expect(state.finished).toHaveLength(1);
    expect(state.reports).toHaveLength(1);
    expect(
      JSON.stringify({
        outcome,
        reports: state.reports,
        finished: state.finished,
      })
    ).not.toContain("private_marker_must_not_escape");
  });

  test("database settlement exceptions do not leak sensitive text", async () => {
    state.settleThrows = true;
    const outcome = await runTask(agent, input);
    expect(outcome).toMatchObject({
      ok: false,
      status: "failed",
      error: "settlement_failed",
    });
    expect(
      JSON.stringify({
        outcome,
        reports: state.reports,
        finished: state.finished,
      })
    ).not.toContain("private_marker_must_not_escape");
    expect(state.finished[0].error).toBe("settlement_failed");
  });

  test("thrown errors do not leak sensitive text into evidence", async () => {
    state.behavior = "throw_secret";
    const outcome = await runTask(agent, input);
    expect(outcome).toMatchObject({
      ok: false,
      status: "failed",
      error: "tool_error",
    });
    expect(
      JSON.stringify({
        outcome,
        reports: state.reports,
        finished: state.finished,
      })
    ).not.toContain("private_marker_must_not_escape");
    expect(state.finished[0].error).toBe("worker_execution_failed");
  });

  test("a normal failure is not misclassified as a timeout", async () => {
    state.behavior = "failure";
    expect(await runTask(agent, input)).toMatchObject({
      ok: false,
      status: "failed",
      error: "tool_failed",
    });
    expect(state.finished).toEqual([
      expect.objectContaining({ status: "failed" }),
    ]);
  });

  test("a foreign workspace or unassigned tool cannot start an attempt", async () => {
    expect(
      await runTask({ ...agent, organizationId: "org-b" }, input)
    ).toMatchObject({ ok: false, error: "task_not_found" });
    expect(await runTask({ ...agent, allowedTools: [] }, input)).toMatchObject({
      ok: false,
      error: "tool_not_assigned",
    });
    expect(state.claimed).toBe(0);
    expect(state.started).toBe(0);
    expect(state.ran).toBe(0);
  });
});
